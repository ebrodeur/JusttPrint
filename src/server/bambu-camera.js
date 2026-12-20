'use strict';

/**
 * The camera of a Bambu Lab P1 or A1 printer over the LAN: TLS on port 6000, signed in with bblp
 * and the access code; the printer then sends JPEG pictures, about one a second, each after a
 * 16-byte header whose first four bytes (little-endian) are its length.
 *
 * The X1, X2, H2 and P2 stream H.264 video over RTSPS on port 322 instead (fork): ffmpeg reads it
 * (rtsps://bblp:<access code>@printer:322/streaming/live/1) and writes JPEG pictures, two a second.
 * (A plain-RTSP proxy in between does not work: the X2D redirects plain RTSP to RTSPS.) Some
 * printers take only one camera viewer at a time.
 *
 * A camera is opened only while someone looks: each picture asked for keeps it open for
 * IDLE_MS, then it closes. Browsers get the latest picture at GET /api/printers/:id/camera.
 */

const tls = require('tls');
const net = require('net');
const { spawn } = require('child_process');

const PORT = 6000;
const RTSP_PORT = 322;
/** Pictures a second ffmpeg writes from the RTSP video. */
const RTSP_FPS = 2;
const OFF = 'the camera is off: turn on LAN Mode Liveview on the printer';

/** Printers that stream RTSP on port 322 (by model: X1C, X1E, X2D, H2D, H2S, P2S…). */
function usesRtsp(model) {
  const name = String(model || '')
    .replace(/^\s*bambu\s*lab\s*/i, '')
    .trim();
  return /^(X1|X2|H2|P2)/i.test(name);
}

/** Whole JPEG pictures (FF D8 … FF D9) in what ffmpeg wrote, and what is left for next time. */
function splitJpegs(buffer) {
  const frames = [];
  let offset = 0;
  for (;;) {
    const start = buffer.indexOf(Buffer.from([0xff, 0xd8]), offset);
    if (start < 0) return { frames, rest: Buffer.alloc(0) };
    const end = buffer.indexOf(Buffer.from([0xff, 0xd9]), start + 2);
    if (end < 0) {
      const rest = buffer.subarray(start);
      if (rest.length > MAX_FRAME) throw new Error('the camera sent something that is not a picture');
      return { frames, rest };
    }
    frames.push(Buffer.from(buffer.subarray(start, end + 2)));
    offset = end + 2;
  }
}

/** Why ffmpeg stopped, in words, never with the access code. */
function rtspError(stderr, secret) {
  const text = String(stderr || '')
    .split(String(secret || '\u0000'))
    .join('***')
    .split(encodeURIComponent(String(secret || '\u0000')))
    .join('***');
  if (/401|unauthorized/i.test(text)) return 'the camera refused the access code: check it on the printer';
  if (/connection refused/i.test(text)) return OFF;
  const last = text.trim().split('\n').pop();
  return last ? `the camera stream stopped: ${last.replace(/^\[[^\]]*\]\s*/, '').slice(0, 200)}` : 'the camera stream stopped';
}
const IDLE_MS = 20 * 1000;
const RETRY_MS = 5000;
const MAX_FRAME = 4 * 1024 * 1024;

/** The sign-in packet: 0x40, 0x3000, two zeros, then the user and the access code, 32 bytes each. */
function authPacket(username, accessCode) {
  const packet = Buffer.alloc(80);
  packet.writeUInt32LE(0x40, 0);
  packet.writeUInt32LE(0x3000, 4);
  packet.write(String(username).slice(0, 32), 16, 'ascii');
  packet.write(String(accessCode).slice(0, 32), 48, 'ascii');
  return packet;
}

/** JPEG pictures in a stream of bytes, and what is left for next time. */
function readFrames(buffer) {
  const frames = [];
  let offset = 0;
  while (buffer.length - offset >= 16) {
    const size = buffer.readUInt32LE(offset);
    if (size <= 0 || size > MAX_FRAME) throw new Error('the camera sent something that is not a picture');
    if (buffer.length - offset - 16 < size) break;
    const jpeg = buffer.subarray(offset + 16, offset + 16 + size);
    offset += 16 + size;
    // A picture starts with FF D8; anything else is skipped.
    if (jpeg[0] === 0xff && jpeg[1] === 0xd8) frames.push(Buffer.from(jpeg));
  }
  return { frames, rest: buffer.subarray(offset) };
}

/**
 * The cameras. `config(printerId)` answers { host, secret } for a Bambu printer followed live, or
 * null. Tests give `connect` (and `port`, `secure`).
 * Tests also give `spawn`, `ffmpeg` and `rtspPort` for the RTSPS cameras (fork).
 * @param {{ config: (printerId: number) => { host: string, secret: string, model?: string | null, rtsp?: boolean } | null, connect?: (options: any) => any, port?: number, secure?: boolean, now?: () => number, spawn?: typeof spawn, ffmpeg?: string, rtspPort?: number }} deps
 */
function createCameras(deps) {
  const now = deps.now || Date.now;
  // JUSTTPRINT_BAMBU_CAMERA_PORT: another port, for the end-to-end checks' fake printer.
  const port = deps.port || Number(process.env.JUSTTPRINT_BAMBU_CAMERA_PORT) || PORT;
  const rtspPort = deps.rtspPort || Number(process.env.JUSTTPRINT_BAMBU_RTSP_PORT) || RTSP_PORT;
  const ffmpeg = deps.ffmpeg || process.env.JUSTTPRINT_FFMPEG || 'ffmpeg';
  const spawnImpl = deps.spawn || spawn;
  /** @type {Map<number, any>} */
  const cameras = new Map();

  /** A new picture came. */
  function got(camera, jpeg) {
    camera.frame = jpeg;
    camera.frameAt = now();
    camera.error = null;
    for (const waiter of camera.waiters.splice(0)) waiter(camera.frame);
  }

  /** The connection (`handle`) ended: try again while someone still looks. */
  function ended(camera, handle) {
    if (camera.socket !== handle) return;
    camera.socket = null;
    if (!camera.frame && !camera.error) camera.error = 'the camera closed the connection: turn on LAN Mode Liveview on the printer, and check the access code';
    if (camera.wantedUntil > now() && !camera.stopped) {
      camera.retry = setTimeout(() => {
        camera.retry = null;
        if (camera.wantedUntil > now() && !camera.stopped) open(camera);
      }, RETRY_MS);
      camera.retry.unref?.();
    }
  }

  /** X1, X2, H2, P2: ffmpeg reads the RTSPS video and writes JPEG pictures (fork). */
  function openRtsp(camera) {
    const { host, secret } = camera.config;
    /** @type {any} */
    let child = null;
    let done = false;
    /** @type {ReturnType<typeof setInterval> | null} */
    let watchdog = null;
    const handle = {
      destroy() {
        if (done) return;
        done = true;
        if (watchdog) clearInterval(watchdog);
        if (child) child.kill('SIGKILL');
      }
    };
    const finish = () => {
      handle.destroy();
      ended(camera, handle);
    };
    camera.socket = handle;
    const where = String(host).includes(':') ? `[${host}]` : host;
    const url = `rtsps://bblp:${encodeURIComponent(secret)}@${where}:${rtspPort}/streaming/live/1`;
    const args = ['-hide_banner', '-nostdin', '-loglevel', 'error', '-rtsp_transport', 'tcp', '-timeout', '20000000', '-i', url];
    args.push('-an', '-vf', 'scale=1280:-2', '-r', String(RTSP_FPS), '-f', 'mjpeg', '-q:v', '5', 'pipe:1');
    try {
      child = spawnImpl(ffmpeg, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (error) {
      camera.error = error.message;
      finish();
      return;
    }
    let buffer = Buffer.alloc(0);
    let stderr = '';
    let lastFrameAt = now();
    // No picture for 30 seconds: start again.
    const timer = setInterval(() => {
      if (now() - lastFrameAt > 30000) {
        if (!camera.error) camera.error = 'the camera did not send a picture';
        finish();
      }
    }, 5000);
    timer.unref?.();
    watchdog = timer;
    child.on('error', (error) => {
      camera.error = error.code === 'ENOENT' ? 'JusttPrint cannot show this camera: ffmpeg is not installed' : error.message;
      finish();
    });
    child.stdout.on('data', (chunk) => {
      buffer = buffer.length ? Buffer.concat([buffer, chunk]) : chunk;
      let read;
      try {
        read = splitJpegs(buffer);
      } catch (error) {
        camera.error = error.message;
        finish();
        return;
      }
      buffer = Buffer.from(read.rest);
      if (read.frames.length) {
        lastFrameAt = now();
        got(camera, read.frames[read.frames.length - 1]);
      }
    });
    child.stderr.on('data', (chunk) => {
      stderr = (stderr + chunk).slice(-4000);
    });
    child.on('close', () => {
      if (!done && (stderr.trim() || !camera.error)) camera.error = rtspError(stderr, secret);
      finish();
    });
  }

  function open(camera) {
    if (camera.config.rtsp) {
      openRtsp(camera);
      return;
    }
    const { host, secret } = camera.config;
    const options = { host, port, rejectUnauthorized: false };
    const socket = deps.connect ? deps.connect(options) : deps.secure === false ? net.connect(options) : tls.connect(options);
    camera.socket = socket;
    let buffer = Buffer.alloc(0);
    socket.setTimeout(15000, () => socket.destroy(new Error('the camera did not answer')));
    socket.on(deps.secure === false || deps.connect ? 'connect' : 'secureConnect', () => socket.write(authPacket('bblp', secret)));
    socket.on('data', (chunk) => {
      buffer = buffer.length ? Buffer.concat([buffer, chunk]) : chunk;
      let read;
      try {
        read = readFrames(buffer);
      } catch (error) {
        socket.destroy(error);
        return;
      }
      buffer = Buffer.from(read.rest);
      if (read.frames.length) {
        socket.setTimeout(30000);
        got(camera, read.frames[read.frames.length - 1]);
      }
    });
    socket.on('error', (error) => {
      camera.error = error.code === 'ECONNREFUSED' ? OFF : error.message;
    });
    socket.on('close', () => ended(camera, socket));
  }

  function close(camera) {
    camera.stopped = true;
    if (camera.retry) clearTimeout(camera.retry);
    if (camera.idle) clearTimeout(camera.idle);
    const socket = camera.socket;
    camera.socket = null;
    if (socket) socket.destroy();
    for (const waiter of camera.waiters.splice(0)) waiter(null);
  }

  function cameraFor(printerId) {
    const found = deps.config(printerId);
    if (!found) return null;
    const config = { ...found, rtsp: found.rtsp ?? usesRtsp(found.model) };
    const key = `${config.host}|${config.secret}|${config.rtsp ? 'rtsp' : 'jpeg'}`;
    let camera = cameras.get(printerId);
    if (camera && camera.key !== key) {
      close(camera);
      cameras.delete(printerId);
      camera = undefined;
    }
    if (!camera) {
      camera = {
        printerId,
        key,
        config,
        socket: null,
        frame: null,
        frameAt: 0,
        error: null,
        waiters: [],
        wantedUntil: 0,
        retry: null,
        idle: null,
        stopped: false
      };
      cameras.set(printerId, camera);
    }
    return camera;
  }

  /** Keep the camera open a while longer (someone looks), opening it if needed. */
  function want(camera) {
    camera.wantedUntil = now() + IDLE_MS;
    camera.stopped = false;
    if (!camera.socket && !camera.retry) {
      if (camera.error) camera.error = null;
      open(camera);
    }
    if (camera.idle) clearTimeout(camera.idle);
    camera.idle = setTimeout(() => {
      close(camera);
      cameras.delete(camera.printerId);
    }, IDLE_MS);
    camera.idle.unref?.();
  }

  /**
   * The latest picture: { jpeg, at } once there is one (waiting up to `waitMs` for the first, or for
   * one newer than `newerThan`), else { error }. Null when the printer has no camera here.
   * @param {number} printerId
   * @param {{ waitMs?: number, newerThan?: number }} [options]
   */
  async function frame(printerId, options = {}) {
    const camera = cameraFor(printerId);
    if (!camera) return null;
    want(camera);
    const fresh = camera.frame && camera.frameAt > (options.newerThan || 0) && now() - camera.frameAt < 10000;
    if (!fresh) {
      const waitMs = options.waitMs ?? 8000;
      await new Promise((resolve) => {
        const timer = setTimeout(() => {
          camera.waiters = camera.waiters.filter((w) => w !== done);
          resolve(null);
        }, waitMs);
        timer.unref?.();
        const done = (value) => {
          clearTimeout(timer);
          resolve(value);
        };
        camera.waiters.push(done);
      });
    }
    if (camera.frame && now() - camera.frameAt < 15000) return { jpeg: camera.frame, at: camera.frameAt };
    return { error: camera.error || 'no picture from the camera yet: turn on LAN Mode Liveview on the printer' };
  }

  function stop() {
    for (const camera of cameras.values()) close(camera);
    cameras.clear();
  }

  return { frame, stop, _cameras: cameras };
}

/** @type {ReturnType<typeof createCameras> | null} */
let cameras = null;

/** The server's cameras, for the printers bambu-live.js follows. */
function shared() {
  const made = cameras || createCameras({ config: (printerId) => require('./bambu-live').cameraConfig(printerId) });
  cameras = made;
  return made;
}

function stop() {
  if (cameras) cameras.stop();
  cameras = null;
}

/** GET /api/printers/:id/camera: the latest picture, for anyone signed in (http.js registers it after requireAuth). */
function registerCameraRoutes(app) {
  app.get('/api/printers/:id/camera', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(404).end();
    try {
      const picture = await shared().frame(id);
      res.set('Cache-Control', 'no-store');
      if (!picture) return res.status(404).type('text/plain').send('This printer has no camera JusttPrint can read');
      if (!picture.jpeg) return res.status(503).type('text/plain').send(picture.error);
      res.type('image/jpeg').send(picture.jpeg);
    } catch (error) {
      res.status(500).type('text/plain').send(error.message);
    }
  });
}

module.exports = { authPacket, readFrames, splitJpegs, usesRtsp, rtspError, createCameras, shared, stop, registerCameraRoutes, PORT, RTSP_PORT };

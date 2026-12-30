const { Server } = require('socket.io');
const env = require('../config/env');
let io;
const sent = new Set();
const room = (d, date) => `queue:${d}:${date}`;
function init(server) {
  io = new Server(server, { cors: { origin: env.frontendUrl } });
  io.on('connection', (s) => s.on('queue:join', (m) => {
    if (Number.isInteger(m?.doctorId) && /^\d{4}-\d{2}-\d{2}$/.test(m.date)) s.join(room(m.doctorId, m.date));
  }));
}
function emitQueue(d, date, data) {
  if (!io) return;
  const to = io.to(room(d, date));
  to.emit('queue:updated', data);
  let waiting = 0;
  for (const t of data.tokens) {
    const event = t.status === 'CALLED' ? 'token:called'
      : t.status === 'WAITING' && (++waiting <= 3 || t.wait <= 15) ? 'token:approaching' : null;
    const key = `${event}:${d}:${date}:${t.token_number}`;
    if (event && !sent.has(key)) { sent.add(key); to.emit(event, t); }
  }
}
module.exports = { init, emitQueue };

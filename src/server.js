const http = require('http');
const app = require('./app');
const env = require('./config/env');
const server = http.createServer(app);
require('./sockets/tokenSocket').init(server);
server.listen(env.port, () => console.log(`HMS API listening on http://localhost:${env.port}`));

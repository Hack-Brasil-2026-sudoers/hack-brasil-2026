const https = require("node:https");
const other = require("example-http-client");

// ruleid: node-tls-env-verification-disabled
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
// ok: node-tls-env-verification-disabled
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "1";

// ruleid: node-https-verification-disabled
const agent = new https.Agent({ keepAlive: true, rejectUnauthorized: false });
// ok: node-https-verification-disabled
const verified = new https.Agent({ rejectUnauthorized: true });
// ok: node-https-verification-disabled
const unrelated = new other.Agent({ rejectUnauthorized: false });

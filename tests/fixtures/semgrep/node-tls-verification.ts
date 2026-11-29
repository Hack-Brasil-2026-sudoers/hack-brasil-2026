import { Agent as NodeAgent } from "node:https";
import { Agent } from "https";
import * as https from "https";

// ruleid: node-tls-env-verification-disabled
process.env["NODE_TLS_REJECT_UNAUTHORIZED"] = "0";
// ok: node-tls-env-verification-disabled
process.env["NODE_TLS_REJECT_UNAUTHORIZED"] = "1";

// ruleid: node-https-verification-disabled
const agent: NodeAgent = new NodeAgent({ rejectUnauthorized: false });
// ruleid: node-https-verification-disabled
const named = new Agent({ rejectUnauthorized: false });
// ruleid: node-https-verification-disabled
const request = https.request({ rejectUnauthorized: false });
// ok: node-https-verification-disabled
const verified = https.request({ rejectUnauthorized: true });

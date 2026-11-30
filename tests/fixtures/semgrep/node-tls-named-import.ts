import { Agent } from "node:https";
import { Agent as OtherAgent } from "example-http-client";

// ruleid: node-https-verification-disabled
const agent = new Agent({ rejectUnauthorized: false });
// ok: node-https-verification-disabled
const verified = new Agent({ rejectUnauthorized: true });
// ok: node-https-verification-disabled
const unrelated = new OtherAgent({ rejectUnauthorized: false });

const cors = require("cors");
const express = require("express");
const unrelated = require("another-middleware");
const app = express();

// ruleid: express-cors-credentials-any-origin
app.use(cors({ origin: true, credentials: true }));
// ok: express-cors-credentials-any-origin
app.use(cors({ origin: ["https://app.example"], credentials: true }));
// ok: express-cors-credentials-any-origin
app.use(unrelated({ origin: true, credentials: true }));

app.use(function (error, req, res, next) {
  // ruleid: express-error-stack-in-response
  res.status(500).json({ error: error.stack });
});

app.use(function (error, req, res, next) {
  console.error(error.stack);
  if (process.env.NODE_ENV === "development") {
    // ok: express-error-stack-in-response
    return res.status(500).send(error.stack);
  }
  // ok: express-error-stack-in-response
  res.status(500).json({ error: "Something went wrong" });
});

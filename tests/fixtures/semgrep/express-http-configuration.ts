import configureCors from "cors";
import express, { type Request, type Response, type NextFunction } from "express";

const app = express();

// ruleid: express-cors-credentials-any-origin
app.use(configureCors({ credentials: true, origin: true }));
// ok: express-cors-credentials-any-origin
app.use(configureCors({ origin: true, credentials: false }));

app.use((error: Error, req: Request, res: Response, next: NextFunction) => {
  // ruleid: express-error-stack-in-response
  res.send(error.stack);
});

app.use((req: Request, res: Response, next: NextFunction) => {
  const error = new Error();
  // ok: express-error-stack-in-response
  console.error(error.stack);
  res.send("Something went wrong");
});

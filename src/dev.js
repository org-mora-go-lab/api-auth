import { createServer } from "node:http";
import app from "./app.js";

createServer(app).listen(Number(process.env.PORT || 4203), "127.0.0.1", () => {
  console.log(`api-auth: http://localhost:${process.env.PORT || 4203}`);
});

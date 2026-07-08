import { createServerApp } from "./src/http-app.js";
import { loadData } from "./src/data-store.js";

const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || "127.0.0.1";
const server = createServerApp(loadData());

server.listen(port, host, () => {
  console.log(`datacenter-mgr listening on http://${host}:${port}`);
});

import { createApp } from "../src/server.mjs";
import { binds } from "../src/press.mjs";
import { fakeTestril } from "./fake-testril.mjs";

const fake = fakeTestril({ indexed: binds.map((bind) => bind.function_slug) });
const app = createApp({
  testrilUrl: await fake.listen(),
  walletRunEnabled: true,
});
app.listen(Number(process.env.PORT), "127.0.0.1");
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, async () => {
    app.close();
    app.closeAllConnections();
    await fake.close();
  });

import { createApp } from "../src/server.mjs";
import { fakeTestril } from "./fake-testril.mjs";
import { fixtureBinds, fixtureRows } from "./fixture.mjs";

const fake = fakeTestril({
  rows: fixtureRows(),
  indexed: fixtureBinds.map((bind) => bind.function_slug),
});
const app = createApp({ testrilUrl: await fake.listen() });
app.listen(Number(process.env.PORT), "127.0.0.1");
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, async () => {
    app.close();
    app.closeAllConnections();
    await fake.close();
  });

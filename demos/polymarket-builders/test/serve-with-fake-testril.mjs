import { createApp } from "../src/server.mjs";
import { fakeTestril } from "./fake-testril.mjs";
import { fixtureRows } from "./fixture.mjs";

const fake = fakeTestril({
  rows: fixtureRows(),
  indexed: [
    "polymarket_clob.builder_volume",
    "conditional_tokens.condition_payouts",
  ],
});
const app = createApp({ testrilUrl: await fake.listen() });
app.listen(Number(process.env.PORT), "127.0.0.1");
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, async () => {
    app.close();
    app.closeAllConnections();
    await fake.close();
  });

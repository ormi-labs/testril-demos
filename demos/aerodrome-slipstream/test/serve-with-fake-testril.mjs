import { createApp } from "../src/server.mjs";
import { fakeTestril } from "./fake-testril.mjs";
import { fixtureRows } from "./fixture.mjs";

const fake = fakeTestril({
  rows: fixtureRows(),
  indexed: ["uniswap_v3.pool_list", "uniswap_v3.pool_volume"],
});
const app = createApp({ testrilUrl: await fake.listen() });
app.listen(Number(process.env.PORT), "127.0.0.1");
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, async () => {
    app.close();
    app.closeAllConnections();
    await fake.close();
  });

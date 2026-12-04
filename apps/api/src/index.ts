import { createApp } from "./app";
import { config } from "./config";
import { migrate } from "./migrate";

async function main() {
  await migrate();
  createApp().listen(config.port, () => {
    console.log(`Ticketing API listening on http://localhost:${config.port}`);
  });
}

main().catch((e) => {
  console.error("Failed to start:", e.code ?? "", e.message);
  if (e.code === "ECONNREFUSED") {
    console.error("Cannot reach MySQL. Is it running? Try: docker compose up -d");
  }
  process.exit(1);
});

import { createApp } from "./app.factory";
import { loadEnv } from "./common/env";

async function bootstrap() {
  const app = await createApp();
  await app.listen(loadEnv().PORT);
}
void bootstrap();

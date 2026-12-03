import { DurableObject } from "cloudflare:workers";
import { CATALOG_KEY, replaceSnapshot } from "./ingest.mjs";

export { default } from "./worker.mjs";

export class PriceSnapshot extends DurableObject {
  read() {
    return this.ctx.storage.kv.get(CATALOG_KEY);
  }

  replace(snapshot) {
    return replaceSnapshot(this.ctx.storage.kv, snapshot);
  }
}

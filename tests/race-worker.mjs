import { once } from "node:events";
import { getPostgres } from "../.test-build/db.js";
import { getRedis } from "../.test-build/redis.js";
import { handleShorten } from "../.test-build/shorten-handler.js";
import { shortCodeMightExist } from "../.test-build/url-bloom.js";

const redis = getRedis();
const evalScript = redis.eval.bind(redis);
let firstEval = true;
redis.eval = async (...args) => {
  const result = await evalScript(...args);
  if (firstEval) {
    firstEval = false;
    const proceed = once(process, "message");
    process.send({ firstRead: result });
    await proceed;
  }
  return result;
};

const db = getPostgres();
const execute = db.execute;
let collisions = 0;
db.execute = async (...args) => {
  try {
    return await execute(...args);
  } catch (error) {
    if (error.code === "23505" && error.constraint === "urls_short_url_key") collisions += 1;
    throw error;
  }
};

const response = await handleShorten(new Request("http://localhost/api/shorten", {
  method: "POST",
  body: JSON.stringify({ url: process.argv[2] }),
}));
process.send({ status: response.status, body: await response.json(), collisions });
const [codes] = await once(process, "message");
const membership = await Promise.all(codes.map(shortCodeMightExist));
redis.disconnect();
process.send({ membership }, () => process.exit(0));

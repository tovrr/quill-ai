import { after } from "next/server";

/**
 * Lets an answer run to its end when the reader leaves (Stop, a closed tab), so that its real cost
 * is saved: a stream that is no longer read stops before recordModelUsage.
 *
 * The answer is read twice, by the client and here. `after` keeps the function alive for the
 * second reading, within the route's maxDuration.
 */
export function finishAfterDisconnect<T>(stream: ReadableStream<T>): ReadableStream<T> {
  const [toClient, toEnd] = stream.tee();
  const finished = readToEnd(toEnd);
  try {
    after(finished);
  } catch {
    // Outside a request (tests, scripts): it runs all the same.
  }
  return toClient;
}

async function readToEnd(stream: ReadableStream<unknown>): Promise<void> {
  const reader = stream.getReader();
  try {
    while (!(await reader.read()).done);
  } catch {
    // The client's copy carries the same error, and the route reports it.
  }
}

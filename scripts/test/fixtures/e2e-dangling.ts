import { main } from "../../../e2e/lib/harness.js";
void main("dangling", async () => {
  setTimeout(() => console.log("late"), 60_000); // an abandoned long-poll
  console.log("done");
});

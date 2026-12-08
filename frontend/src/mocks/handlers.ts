import { chatHandlers } from "@/mocks/chat";
import { gameHandlers } from "@/mocks/games";
import { healthHandlers } from "@/mocks/health";
import { rulebookHandlers } from "@/mocks/rulebooks";

// Each resource's file holds its handlers by endpoint, with named variants (empty, loading, errors)
// that a story or test switches on with `msw.use(...)` or `server.use(...)`.

/** Default handlers: every endpoint answers normally from the fixtures. */
export const handlers = [
  healthHandlers.ok,
  gameHandlers.list.ok,
  gameHandlers.create.ok,
  gameHandlers.get.ok,
  gameHandlers.update.ok,
  gameHandlers.delete.ok,
  rulebookHandlers.listForGame.ok,
  rulebookHandlers.add.ok,
  rulebookHandlers.listAll.ok,
  rulebookHandlers.file.ok,
  rulebookHandlers.update.ok,
  rulebookHandlers.delete.ok,
  rulebookHandlers.markdown.ok,
  rulebookHandlers.updateMarkdown.ok,
  rulebookHandlers.ingest.ok,
  chatHandlers.list.ok,
  chatHandlers.create.ok,
  chatHandlers.get.ok,
  chatHandlers.rename.ok,
  chatHandlers.delete.ok,
  chatHandlers.send.rulesAnswer,
  chatHandlers.setScope.ok,
];

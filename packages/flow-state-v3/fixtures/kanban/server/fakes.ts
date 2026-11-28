import { Fake } from "../../../src/host/testing/index.ts";
import { CardsFake } from "../domain/cards-server.ts";
import { BoardSocket, boardEvents } from "../streams/board-socket.ts";
import { BoardsFake } from "./boards.ts";

/**
 * The deterministic board events the Stories push.
 */
export const fakeCardEvents = Fake.stream(boardEvents);

/**
 * The tracker's servers as fakes: the boards and cards services and the board events socket.
 */
export const kanbanFakes = [BoardsFake, CardsFake, fakeCardEvents.layer(BoardSocket)] as const;

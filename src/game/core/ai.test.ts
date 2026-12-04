import { describe, expect, it } from "vitest";
import { thinkBots, type WorldGrids } from "./ai";
import { CFG, createGame, DIFFICULTY } from "./index";
import { createGrid, gridInsert } from "./grid";
import { spawnSnake } from "./state";

describe("bot collision avoidance", () => {
  it("steers away from a large snake body across grid cells", () => {
    const state = createGame({
      difficulty: "easy",
      seed: 1,
      noPlayer: true,
      minTotalSnakes: 0,
    });
    const bot = spawnSnake(state, {
      name: "bot",
      isPlayer: false,
      hue: 0,
      at: { x: 5, y: 0 },
      length: CFG.startLength,
    });
    const obstacle = spawnSnake(state, {
      name: "large",
      isPlayer: false,
      hue: 180,
      at: { x: 121, y: 0 },
      length: CFG.maxSegments,
    });
    obstacle.body = [{ x: 121, y: 0 }];
    bot.angle = 0;
    bot.ai!.targetAngle = 0;
    state.tick = (DIFFICULTY.easy.think - (bot.id % DIFFICULTY.easy.think)) % DIFFICULTY.easy.think;
    state.orbs = [{ id: 10000, x: 100, y: 0, r: 4, value: 1, hue: 0 }];

    const grids: WorldGrids = {
      bodies: createGrid(CFG.gridCell, state.worldRadius),
      orbs: createGrid(CFG.gridCell, state.worldRadius),
    };
    for (let snakeIndex = 0; snakeIndex < state.snakes.length; snakeIndex++) {
      const snake = state.snakes[snakeIndex]!;
      for (let segmentIndex = 0; segmentIndex < snake.body.length; segmentIndex++) {
        const segment = snake.body[segmentIndex]!;
        gridInsert(grids.bodies, segment.x, segment.y, snakeIndex * 4096 + segmentIndex);
      }
    }
    gridInsert(grids.orbs, 100, 0, 0);

    thinkBots(state, grids);

    expect(bot.ai!.targetAngle).not.toBe(0);
  });
});

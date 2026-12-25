import { expect, test } from "bun:test";

import { Gestures, moved, stickSpeed } from "./gestures";

function setup() {
  const done: string[] = [];
  const pad = new Gestures({
    move: (across, down) => done.push(`move ${across},${down}`),
    click: (button) => done.push(button),
    hold: (isDown) => done.push(isDown ? "down" : "up"),
    scroll: (down) => done.push(`scroll ${down}`),
  });
  return { pad, done };
}

test("a tap clicks, also one that rolls a little, and one that stays does not", () => {
  const { pad, done } = setup();
  pad.down(1, 50, 50, 0);
  pad.up(1, 120);
  pad.down(2, 200, 50, 1000);
  pad.move(2, 209, 50);
  pad.up(2, 1120);
  pad.down(3, 50, 50, 2000);
  pad.up(3, 2600);
  expect(done).toEqual(["left", "move 9,0", "left"]);
});

test("a tap and then a finger near to it drags, and one elsewhere or later only moves", () => {
  for (const [x, time, begins] of [
    [110, 200, true],
    [250, 200, false],
    [110, 600, false],
  ] as const) {
    const { pad, done } = setup();
    pad.down(1, 100, 100, 0);
    pad.up(1, 50);
    pad.down(2, x, 100, time);
    pad.move(2, x + 30, 100);
    pad.up(2, time + 500);
    expect(done).toEqual(begins ? ["left", "down", "move 30,0", "up"] : ["left", "move 30,0"]);
  }
});

test("two fingers scroll or are the right button, and the last of them is no click", () => {
  const { pad, done } = setup();
  pad.down(1, 100, 100, 0);
  pad.down(2, 140, 100, 20);
  pad.up(1, 100);
  pad.up(2, 120);
  expect(done.splice(0)).toEqual(["right"]);
  pad.down(3, 100, 100, 1000);
  pad.down(4, 140, 100, 1020);
  pad.move(3, 100, 120);
  pad.move(4, 140, 120);
  pad.up(3, 1100);
  pad.up(4, 1110);
  // What is under the fingers goes with them.
  expect(done).toEqual(["scroll -10", "scroll -10"]);
});

test("three fingers drag, and what is pressed is let go when the system takes the fingers", () => {
  const { pad, done } = setup();
  pad.down(1, 100, 100, 0);
  pad.down(2, 140, 100, 20);
  pad.down(3, 180, 100, 40);
  pad.move(1, 130, 100);
  pad.cancel();
  expect(done).toEqual(["down", "move 10,0", "up"]);
});

test("a finger whose end nobody told does not spoil the next one", () => {
  const { pad, done } = setup();
  pad.down(1, 50, 50, 0);
  pad.down(2, 50, 50, 1000, true);
  pad.up(2, 1100);
  expect(done).toEqual(["left"]);
});

test("the pointer goes further with a quick finger, less far when magnified, and stays on the screen", () => {
  const from = { x: 0.5, y: 0.5 };
  const pad = { width: 400, zoom: 1, shape: 1.6 };
  const slow = moved(from, { across: 10, down: 0, ms: 100 }, pad);
  const quick = moved(from, { across: 10, down: 0, ms: 10 }, pad);
  const near = moved(from, { across: 10, down: 0, ms: 100 }, { ...pad, zoom: 4 });
  expect(quick.x).toBeGreaterThan(slow.x);
  expect(near.x - 0.5).toBeCloseTo((slow.x - 0.5) / 4);
  expect(moved(from, { across: -4000, down: 4000, ms: 10 }, pad)).toEqual({ x: 0, y: 1 });
});

test("the stick rests in its middle, and turns faster the further it is pushed", () => {
  expect(stickSpeed(5)).toBe(0);
  expect(stickSpeed(20)).toBeGreaterThan(stickSpeed(10));
  expect(stickSpeed(-500)).toBe(-2400);
});

import { expect, test } from "bun:test";

import { smoothed, unsmoothed, wayOf } from "./settings";

test("adds what a live screen needs, and takes only that away again", () => {
  const own = ["-vnc", "127.0.0.1:5", "-device", "usb-tablet"];
  for (const hardware of [["virtio-gpu-gl-pci"], ["virtio-ramfb-gl", "virtio-gpu-pci"], ["virtio-gpu-pci"], []]) {
    const before = { args: own, hardware };
    const after = smoothed(before, 21_000);
    expect(wayOf(before)).toBeUndefined();
    expect(wayOf(after)).toEqual({ port: 26_900, isShared: false });
    expect(after.args.slice(0, 4)).toEqual(own);
    expect(after.hardware.join()).not.toContain("-gl");
    expect(smoothed(after)).toBe(after);
    expect(unsmoothed({ ...after, args: [...after.args, "-later"] }).args).toEqual([...own, "-later"]);
  }
  const one = { args: [], hardware: ["virtio-ramfb-gl"] };
  expect(unsmoothed(smoothed(one))).toEqual(one);
  // Only those that had one, and all of them where an older App did not say which.
  const two = { args: [], hardware: ["virtio-gpu-pci", "virtio-gpu-gl-pci"] };
  expect(unsmoothed(smoothed(two))).toEqual(two);
  const old = smoothed(two);
  expect(
    unsmoothed({ ...old, args: old.args.map((arg) => arg.replace("veynode-gl-1", "veynode-gl")) }).hardware,
  ).toEqual(["virtio-gpu-gl-pci", "virtio-gpu-gl-pci"]);
  const plain = { args: [], hardware: ["virtio-gpu-pci"] };
  expect(unsmoothed(smoothed(plain))).toEqual(plain);
});

test("a machine that draws where it can be read keeps its accelerator", () => {
  const before = { args: ["-own"], hardware: ["virtio-gpu-gl-pci"] };
  const after = smoothed(before, 21_000, true);
  expect(after.hardware).toEqual(before.hardware);
  expect(wayOf(after)).toEqual({ port: 26_900, isShared: true });
  expect(smoothed(after, 1, true)).toBe(after);
  expect(unsmoothed({ ...after, args: [...after.args, "-later"] })).toEqual({ ...before, args: ["-own", "-later"] });
  for (const hardware of [["virtio-ramfb-gl"], ["virtio-gpu-pci"], ["virtio-gpu-gl-pci", "virtio-gpu-gl-pci"], []])
    expect(wayOf(smoothed({ args: [], hardware }, 21_000, true))?.isShared).toBe(false);
});

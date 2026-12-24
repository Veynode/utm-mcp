import { expect, test } from "bun:test";

import { portOf, smoothed, unsmoothed } from "./settings";

test("adds what a live screen needs, and takes only that away again", () => {
  const own = ["-vnc", "127.0.0.1:5", "-device", "usb-tablet"];
  for (const hardware of [["virtio-gpu-gl-pci"], ["virtio-ramfb-gl", "virtio-gpu-pci"], ["virtio-gpu-pci"], []]) {
    const before = { args: own, hardware };
    const after = smoothed(before, 21_000);
    expect(portOf(before)).toBeUndefined();
    expect(portOf(after)).toBe(26_900);
    expect(after.args.slice(0, 4)).toEqual(own);
    expect(after.hardware.join()).not.toContain("-gl");
    expect(smoothed(after)).toBe(after);
    expect(unsmoothed({ ...after, args: [...after.args, "-later"] }).args).toEqual([...own, "-later"]);
  }
  const one = { args: [], hardware: ["virtio-ramfb-gl"] };
  expect(unsmoothed(smoothed(one))).toEqual(one);
  const plain = { args: [], hardware: ["virtio-gpu-pci"] };
  expect(unsmoothed(smoothed(plain))).toEqual(plain);
});

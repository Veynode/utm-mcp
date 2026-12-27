import type { Size } from "../messages";

/**
 * Has the desktop of a Linux machine take the size that its screen was asked to have. Those on Wayland do so by
 * themselves, and so do some on X11.
 */
const FOLLOW = `
for id in $(loginctl list-sessions --no-legend | awk '{print $1}'); do
  of() { loginctl show-session "$id" -p "$1" --value; }
  [ "$(of Type)" = x11 ] && [ "$(of State)" = active ] || continue
  name=$(of Name)
  auth=$(getent passwd "$name" | cut -d: -f6)/.Xauthority
  [ -e "/run/user/$(of User)/gdm/Xauthority" ] && auth=/run/user/$(of User)/gdm/Xauthority
  x() { runuser -u "$name" -- env DISPLAY="$(of Display)" XAUTHORITY="$auth" xrandr "$@"; }
  cd /
  screen=$(x | awk '/ connected/ { print $1; exit }')
  [ -n "$MODE" ] || { x --output "$screen" --auto; continue; }
  x --newmode "$NAME" $MODE 2> /dev/null
  x --addmode "$screen" "$NAME" && x --output "$screen" --mode "$NAME"
done
`;
export const followScreen = `MODE=\n${FOLLOW}`;

/** Has it take this size, which nothing else asks it to have. No real screen is there that would mind the times. */
export function followSize({ width, height }: Size): string {
  const [across, down] = [width + 160, height + 40];
  const clock = ((across * down * 60) / 1_000_000).toFixed(2);
  const lines = `${width} ${width + 48} ${width + 80} ${across} ${height} ${height + 3} ${height + 9} ${down}`;
  return `NAME=veynode-${width}x${height}\nMODE="${clock} ${lines} +hsync -vsync"\n${FOLLOW}`;
}

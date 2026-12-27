# Builds screen, for Macs with either processor. Needs Xcode.
set -e
cd "$(dirname "$0")"
parts=$(mktemp -d)
for processor in arm64 x86_64; do
  xcrun swiftc -O -target "$processor-apple-macos13" screen.swift -o "$parts/$processor"
  strip "$parts/$processor"
done
lipo -create "$parts/arm64" "$parts/x86_64" -output screen
codesign --force --sign - --identifier com.veynode.utm-screen screen
rm -r "$parts"

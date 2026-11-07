const lum = (hex: string) => {
  const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) =>
    v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
};
const ratio = (a: string, b: string) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

const candidates: [string, string[]][] = [
  ["white on cyan", ["#0196c8", "#017ba3", "#016d90", "#015f7e", "#0a6c8d", "#0f6f92"]],
  ["cyan text on white", ["#017ba3", "#016d90", "#015f7e", "#0a6c8d"]],
  ["cyan text on cyan-tint #e8f5fa", ["#017ba3", "#016d90", "#015f7e", "#0a6c8d", "#0b5f7c"]],
  ["faint grey on white", ["#8b95a5", "#7d8797", "#76808f", "#6b7686", "#646e7f", "#5f6b7d"]],
  ["faint grey on canvas #f6f8fb", ["#76808f", "#6b7686", "#646e7f"]],
  ["soft grey on white", ["#5f6b7d", "#566174"]],
  ["white on navy #101727", ["#ffffff"]],
];

for (const [label, list] of candidates) {
  const against = label.startsWith("white on")
    ? "#ffffff"
    : label.includes("on cyan-tint")
      ? "#e8f5fa"
      : label.includes("on canvas")
        ? "#f6f8fb"
        : label.includes("on navy")
          ? "#101727"
          : "#ffffff";
  const line = list
    .map((hex) => `${hex} ${(label.startsWith("white on") ? ratio("#ffffff", hex) : ratio(hex, against === "#ffffff" ? "#ffffff" : against)).toFixed(2)}`)
    .join("   ");
  console.log(`${label.padEnd(30)} ${label.startsWith("white on") ? "" : `vs ${against}  `}${line}`);
}

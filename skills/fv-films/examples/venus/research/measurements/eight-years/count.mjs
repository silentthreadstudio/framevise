// What the two years give, counted with the film's own numbers: node count.mjs > count.txt
import { readFileSync } from "node:fs";
import vm from "node:vm";

const read = (file) => readFileSync(new URL(`../../../shared/${file}`, import.meta.url), "utf8");
const world = vm.createContext({ Math });
for (const file of ["motion.js", "sky.js"]) vm.runInContext(read(file), world);
const { EARTH, VENUS, LAP, EVERY, LINES, apart } = world.sky;

const round = (n, digits) => n.toFixed(digits);
const passes = [];
for (let day = 1; day <= 2 * LAP; day += 1)
  if (apart(day) < apart(day - 1) && apart(day) <= apart(day + 1)) passes.push(day);
const between = 1 / Math.abs(1 / VENUS.year - 1 / EARTH.year);
const short = (planet) => 360 * (Math.round(LAP / planet.year) - LAP / planet.year);

console.log(`days in the rose            ${LAP}`);
console.log(`lines, one each ${EVERY} days      ${LINES.length}`);
console.log(`years of Earth in that time ${round(LAP / EARTH.year, 3)}`);
console.log(`years of Venus in that time ${round(LAP / VENUS.year, 3)}`);
console.log(`days between close passes   ${round(between, 2)}`);
console.log(`close passes in that time   ${round(LAP / between, 3)}`);
console.log(`close passes, by day        ${passes.filter((d) => d <= LAP + 1).join(", ")}`);
console.log(
  `short of a whole round      Earth ${round(short(EARTH), 1)}, Venus ${round(short(VENUS), 1)} degrees`,
);
console.log(
  `nearest, farthest           ${round(Math.abs(1 - VENUS.away), 3)}, ${round(1 + VENUS.away, 3)} of Earth's distance to the Sun`,
);

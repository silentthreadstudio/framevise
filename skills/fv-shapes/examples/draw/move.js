// The dot is the pen. One line: ground, house, tree. Then it lets go and is the sun.
// 1 SHAPE: your own picture, written in the order in which a hand would go, without a lift.
// LOOK: cool paper, one thick line, one bright thing.
const INK = "#14213d",
  HOT = "#f2542d";
const { travel, glide, spring } = fvMotion;
const { put, stroke, dot, dotAt, play, DUR } = fvPage({ ink: INK, hot: HOT });

const D =
  "M150 1290L270 1290L270 940L230 975L455 760L540 841L540 770L590 770L590 889L680 975L640 940L640 1290L505 1290L505 1100L405 1100L405 1290L836 1290L836 1040C750 1044 715 960 752 896C748 812 826 770 878 800C946 780 1006 838 980 906C1022 972 970 1046 890 1040L862 1040L862 1290L1010 1290";
const line = fvPath.measure(D);
// 2 PATH: how the hand goes, fast on the straight, slow where it turns.
const run = fvPath.pace(line, fvPath.careful(line, 3100, 900));
// 3 TIMES: when it starts, and px a second on the straight and in the corners (above).
const FROM = 0.3,
  LIFT = FROM + run.seconds;
const path = stroke(15);
const ball = dot();
const OUT = 3.45;
play((t) => {
  const share = run.way(t - FROM);
  const tail = travel(t, OUT, DUR - 0.12);
  put(path, { d: line.piece(tail, share) });
  const p = line.at(share);
  // The dot leaves the line with the speed it has, slows, hangs as the sun, then drops into the next page.
  let { x, y } = p;
  if (t > LIFT) {
    const v = run.speed(run.seconds);
    x = glide(t, [LIFT, 1010, 700], [LIFT + 0.75, 770, 0]);
    y = glide(t, [LIFT, 1290, -v * 0.6], [LIFT + 0.75, 560, 0]);
  }
  if (t > OUT) {
    x = glide(t, [OUT, 770, 0], [DUR, 372, 0]);
    y = glide(t, [OUT, 560, 0], [DUR, 790, 0]);
  }
  const big = spring(t - LIFT - 0.25, 1.7, 0.5) * (1 - travel(t, OUT, DUR - 0.1));
  dotAt(ball, x, y, 26 + 44 * big);
});

import type { FilmId } from "./films.ts";

/** What somebody wants to make, in the order the page shows it. */
export const KINDS = [
  "Launch a product",
  "Tell a story",
  "Explain something",
  "Show an app",
  "Create a character",
] as const;

/** A few seconds of the film that show one of its moves. */
export interface Move {
  name: string;
  from: number;
  seconds: number;
}

/**
 * A recipe is how a film was made: what stays, what has to be new, what would break it, and how it
 * moves. It is no copy of the film. The one list of them; `FILMS` says which may be shown.
 */
export interface Recipe {
  id: FilmId;
  kind: (typeof KINDS)[number];
  /** Under its picture in the list. */
  line: string;
  /** Under its name on its own page. */
  promise: string;
  stays: string[];
  /** What the person has to bring. */
  fresh: string[];
  never: string;
  /** An idea to stand in the line that is copied, until the person writes their own. */
  idea: string;
  moves: [Move, Move, Move, Move, Move];
  /** The second of its picture, and where its five silent seconds begin. */
  picture: number;
  loop: number;
}

export const RECIPES: Recipe[] = [
  {
    id: "lio",
    kind: "Launch a product",
    line: "One letter does all the work.",
    promise: "One letter of the logo does all the work, until it is the page.",
    stays: [
      "The logo is the hero, from the first second to the last.",
      "One hand moves everything.",
      "Every change is something you see happen.",
    ],
    fresh: [
      "Your product, and the letter that acts.",
      "What that letter becomes.",
      "The place it all opens into.",
    ],
    never: "Words that explain what you already see.",
    idea: "my running app",
    moves: [
      { name: "A letter stretches", from: 5.6, seconds: 3 },
      { name: "Grain by grain", from: 11.8, seconds: 3 },
      { name: "It changes its mind", from: 17.2, seconds: 3 },
      { name: "The page opens", from: 25, seconds: 2.6 },
      { name: "The green goes", from: 29.6, seconds: 3.4 },
    ],
    picture: 16.6,
    loop: 14.6,
  },
  {
    id: "bricks",
    kind: "Launch a product",
    line: "The page is built by hand, then the lamp jumps out.",
    promise: "A page you build with your hands, until somebody asks for the night.",
    stays: [
      "Everything is made of one material.",
      "It works like the real thing, and you see it used.",
      "One short wish changes the whole place.",
    ],
    fresh: [
      "Your material.",
      "What gets built with it.",
      "The wish, and what nobody expects from it.",
    ],
    never: "A second material, only because it is prettier.",
    idea: "my coffee shop",
    moves: [
      { name: "A block finds its place", from: 3.4, seconds: 3 },
      { name: "The wish", from: 15.4, seconds: 3 },
      { name: "The lamp jumps out", from: 18, seconds: 3 },
      { name: "Into the water", from: 21.6, seconds: 3 },
      { name: "It goes live", from: 27.6, seconds: 3.4 },
    ],
    picture: 20.4,
    loop: 17.6,
  },
  {
    id: "orbe",
    kind: "Launch a product",
    line: "A card leaves the phone and shows its world.",
    promise: "The product leaves its own screen, does its job in the world, and goes back in.",
    stays: [
      "One object that people know, with weight. It moves only to do something.",
      "What the customer hates is damage to one number.",
      "It ends where it began, back on its screen.",
    ],
    fresh: [
      "Your object, and the screen it lives on.",
      "The number your customer hates.",
      "Two or three places where it works.",
    ],
    never: "An object that spins for show.",
    idea: "my parking app",
    moves: [
      { name: "It leaves the glass", from: 7, seconds: 3 },
      { name: "A number is cut", from: 10, seconds: 3.4 },
      { name: "The digits are a globe", from: 14.6, seconds: 3.4 },
      { name: "It pays", from: 21.4, seconds: 3.4 },
      { name: "It freezes", from: 32, seconds: 3.4 },
    ],
    picture: 28,
    loop: 21,
  },
  {
    id: "brota",
    kind: "Launch a product",
    line: "The logo builds the product.",
    promise: "The shapes of a logo build the product, then become the logo again.",
    stays: [
      "One object goes through the whole film and is always itself.",
      "Every change is a merge, a split, a stretch or a fall.",
      "Fast between stops, sharp at each of them.",
    ],
    fresh: [
      "A logo that breaks into two to four simple shapes.",
      "One action, in under five words.",
      "The real result, with numbers that add up.",
    ],
    never: "A line that crosses the words.",
    idea: "my booking tool",
    moves: [
      { name: "The logo is a field", from: 0.4, seconds: 3 },
      { name: "A word is a chart", from: 5, seconds: 3 },
      { name: "One unbroken line", from: 12, seconds: 3.4 },
      { name: "It divides", from: 18, seconds: 3.4 },
      { name: "Make it dark", from: 31.4, seconds: 3.4 },
    ],
    picture: 29,
    loop: 6.6,
  },
  {
    id: "circle",
    kind: "Tell a story",
    line: "One shape never leaves the picture.",
    promise: "One shape lives through many worlds. The last line repeats the first and means more.",
    stays: [
      "The shape never leaves the picture.",
      "Every change of world has its reason in the story.",
      "Silence before the two biggest moments.",
    ],
    fresh: [
      "Your shape, in a colour that nothing else has.",
      "A plain sentence that sounds small at first.",
      "What the shape had to go through.",
    ],
    never: "Anything that hangs in the air.",
    idea: "why I draw every day",
    moves: [
      { name: "It leaves the sentence", from: 0.8, seconds: 3.2 },
      { name: "Birds are an eye", from: 16.6, seconds: 3.4 },
      { name: "It gets its corners off", from: 28, seconds: 3.4 },
      { name: "It falls", from: 42.4, seconds: 3.4 },
      { name: "The same sentence", from: 49.6, seconds: 3.4 },
    ],
    picture: 13.2,
    loop: 11.6,
  },
  {
    id: "cursor",
    kind: "Tell a story",
    line: "A tiny thing, filmed like a wild animal.",
    promise: "An everyday thing, filmed like a wild animal, completely seriously.",
    stays: [
      "No face. The character is only in how it moves.",
      "A calm narrator, and pauses that do the frightening.",
      "Silence, and then the act.",
    ],
    fresh: [
      "Your ordinary thing, and the one thing it should not do.",
      "The place it lives in, seen far too close.",
      "A consequence that can look back.",
    ],
    never: "A narrator slowed down for effect.",
    idea: "the last biscuit in the office",
    moves: [
      { name: "Alone", from: 1, seconds: 3 },
      { name: "The herd leaves", from: 8, seconds: 3.4 },
      { name: "A false start", from: 20.4, seconds: 3.4 },
      { name: "It does it", from: 30.2, seconds: 3.2 },
      { name: "Something looks back", from: 36, seconds: 3.4 },
    ],
    picture: 28.6,
    loop: 26.6,
  },
  {
    id: "sign",
    kind: "Tell a story",
    line: "One line that never stops.",
    promise: "One mark made at the start never stops, and draws everything it made possible.",
    stays: [
      "A stroke begins where the line has arrived, and not before.",
      "The camera is closest at the best change.",
      "We go back once, and it was one line all the time.",
    ],
    fresh: [
      "One small action, and its real material.",
      "A name.",
      "Four things it leads to, from everyday to intimate.",
    ],
    never: "A list of features.",
    idea: "my grandfather's workshop",
    moves: [
      { name: "The pen", from: 1.6, seconds: 3.2 },
      { name: "A plan stands up", from: 8.6, seconds: 3.4 },
      { name: "An awning is a bridge", from: 20.4, seconds: 3.4 },
      { name: "Two rings", from: 28.4, seconds: 3.2 },
      { name: "It was one signature", from: 32.4, seconds: 3.4 },
    ],
    picture: 12.6,
    loop: 9,
  },
  {
    id: "llm",
    kind: "Explain something",
    line: "The data draws itself.",
    promise: "One small human example goes through the real machine. Every shape is a real value.",
    stays: [
      "Real numbers only, with their source on the screen.",
      "One colour belongs to the example, from start to end.",
      "Each step grows out of the shape before it.",
    ],
    fresh: [
      "One example that everybody knows, in under ten words.",
      "The real process, run for real.",
      "A result that is a good last line.",
    ],
    never: "A number that nobody measured.",
    idea: "how a parcel finds my door",
    moves: [
      { name: "The question", from: 2, seconds: 3.2 },
      { name: "It is cut in pieces", from: 9.6, seconds: 3.4 },
      { name: "One of many lists", from: 24, seconds: 3.4 },
      { name: "The search", from: 41, seconds: 3.4 },
      { name: "The draw", from: 71, seconds: 3.4 },
    ],
    picture: 36.4,
    loop: 36,
  },
  {
    id: "juno",
    kind: "Show an app",
    line: "It does the chores and leaves you the human one.",
    promise:
      "A product does several small things perfectly, then says no to the one that is yours.",
    stays: [
      "One thread of light runs through every place.",
      "Each chore has a light, a colour and a camera of its own.",
      "The turn gets the most room.",
    ],
    fresh: [
      "One request that everybody has made.",
      "Three or four chores, each in another place.",
      "The one thing it should not do for you.",
    ],
    never: "All of it in the same room.",
    idea: "my travel assistant",
    moves: [
      { name: "A voice is words", from: 0.6, seconds: 3.2 },
      { name: "A gap is a window", from: 8, seconds: 3.4 },
      { name: "The route is a rim", from: 13.4, seconds: 3.4 },
      { name: "The rim blooms", from: 17.4, seconds: 3.4 },
      { name: "It takes it back", from: 31.4, seconds: 3.4 },
    ],
    picture: 11,
    loop: 9,
  },
  {
    id: "panel",
    kind: "Create a character",
    line: "A drawn man sees THE END coming.",
    promise: "A figure of a few lines, with a life inside, whose world is the page he is drawn on.",
    stays: [
      "He thinks before he moves: first the head, then a rest, then the rest of him.",
      "Everything he touches is a part of the page.",
      "No cut. The camera travels over one page.",
    ],
    fresh: [
      "One trait and one fear.",
      "The parts of his world he can touch.",
      "A last picture that changes the first.",
    ],
    never: "A stick figure that people know from somewhere else.",
    idea: "a comma that is afraid of the full stop",
    moves: [
      { name: "He strolls", from: 2, seconds: 3.2 },
      { name: "The page is a wall", from: 15.6, seconds: 3.4 },
      { name: "Letters are wheels", from: 23.4, seconds: 3.4 },
      { name: "Alone with a letter", from: 34.6, seconds: 3.4 },
      { name: "A door of ink", from: 45.6, seconds: 3.4 },
    ],
    picture: 34.6,
    loop: 23.4,
  },
  {
    id: "hey",
    kind: "Create a character",
    line: "He lives while somebody looks.",
    promise: "He talks to whoever is watching. When the film begins again, it wakes him again.",
    stays: [
      "Two dots for eyes, and only when he looks at you.",
      "When he stops, everything stops, and the sound too.",
      "The last pose is the first one.",
    ],
    fresh: [
      "Your character, and what he wants from the one who looks.",
      "What he shows off, each time a little worse.",
      "A pose that can be the beginning and the end.",
    ],
    never: "Asking for a like.",
    idea: "a street lamp that is afraid of the dark",
    moves: [
      { name: "He wakes", from: 0.4, seconds: 3.2 },
      { name: "He sees you", from: 12.6, seconds: 3.4 },
      { name: "He shows off", from: 18, seconds: 3.4 },
      { name: "You look away", from: 31.6, seconds: 3.4 },
      { name: "The first pose", from: 45.4, seconds: 3.4 },
    ],
    picture: 13.4,
    loop: 18,
  },
];

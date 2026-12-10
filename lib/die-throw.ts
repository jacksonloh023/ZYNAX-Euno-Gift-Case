// Opposite faces on a standard die add to seven.
export const dieSides = [
  {value: 1, place: "rotateY(0deg)", x: 0, y: 0},
  {value: 2, place: "rotateY(90deg)", x: 0, y: -90},
  {value: 3, place: "rotateX(90deg)", x: -90, y: 0},
  {value: 4, place: "rotateX(-90deg)", x: 90, y: 0},
  {value: 5, place: "rotateY(-90deg)", x: 0, y: 90},
  {value: 6, place: "rotateY(180deg)", x: 0, y: 180},
];

function orientation(x: number, y: number, twist: number) {
  return `rotateZ(${twist}deg) rotateX(${x}deg) rotateY(${y}deg)`;
}

export const readyOrientation = orientation(0, 90, -7);
export type DieThrow = ReturnType<typeof planThrow>;

function planThrow(side: typeof dieSides[number], duration: number, random: () => number) {
  const direction = random() < .5 ? -1 : 1;
  const twist = 90 * Math.floor(random() * 4) + Math.round(random() * 14 - 7);
  const spinX = side.x + direction * 360 * (1 + Math.floor(random() * 2));
  const spinY = side.y + (random() < .5 ? -360 : 360);
  return {
    result: side.value, duration,
    travel: direction * (9 + Math.round(random() * 6)),
    lift: 8 + Math.round(random() * 5),
    impact: orientation(spinX + 18 * direction, spinY - 12, twist - 8 * direction),
    stop: orientation(spinX, spinY, twist),
    rest: orientation(side.x, side.y, twist),
  };
}

export function makePracticeThrow() {
  const side = dieSides[Math.floor(Math.random() * dieSides.length)];
  return planThrow(side, 1050 + Math.round(Math.random() * 350), Math.random);
}

export function makeLiveThrow(result: number | null, rollId: string, duration: number) {
  const side = dieSides.find(face => face.value === result);
  if (!side) return null;
  // Use the event ID only for the choreography. The game has already rolled the die.
  let seed = 2166136261;
  for (let i = 0; i < rollId.length; i++) seed = Math.imul(seed ^ rollId.charCodeAt(i), 16777619);
  return planThrow(side, duration, () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  });
}

/** Everybody gets the cookies of the next one in the circle. */
export function swap(people) {
  return people.map((person, index) => ({ person, gets: people[(index + 1) % people.length] }));
}

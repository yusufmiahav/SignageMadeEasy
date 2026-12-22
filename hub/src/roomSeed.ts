// Church House's iVvy spaces and the rooms built from them, inserted once by db.ts on
// the first start that has the rooms tables. After that they're ordinary rows, edited
// in the control app's Rooms screen — changing this file does nothing to a hub that
// has already been seeded.

/** Spaces that are one physical room. Each also becomes a room of the same name. */
const SINGLE_SPACES = [
  'Assembly Hall', 'Hoare Memorial Hall', 'Bishop Partridge Hall', 'Harvey Goodwin Suite', 'Convocation Hall',
  'Bishops Robing Room', 'Robert Runcie Room', 'Council Room', 'Abbey Room', 'Westminster Room',
  'Sir Herbert Baker Room', 'Charter Room', 'Jubilee Room', 'Canterbury Room', 'York Room', 'College Room',
  'Temple Room', 'Temple Room 1', 'Temple Room 2', 'Hospitality Suite', "Dean's Yard", 'Room 145', 'Church House Café',
];

const TEMPLE = ['Temple Room', 'Temple Room 1', 'Temple Room 2'];

/**
 * Bookable spaces that make more than one room live. Only the extra rooms are listed —
 * a space always belongs to the room sharing its name. Temple Room 1 and 2 are the two
 * halves of Temple Room, so booking the whole takes both; booking one half says nothing
 * about the other half or the whole.
 */
const COMBINED: Record<string, string[]> = {
  'Harvey Goodwin Suite & Robert Runcie Room': ['Harvey Goodwin Suite', 'Robert Runcie Room'],
  'Harvey Goodwin, Robert Runcie & Temple': ['Harvey Goodwin Suite', 'Robert Runcie Room', ...TEMPLE],
  'Temple Room & Hospitality Suite': [...TEMPLE, 'Hospitality Suite'],
  'Temple Room': ['Temple Room 1', 'Temple Room 2'],
};

/** Whole-building hires: never make a room live, never flagged as unmapped. */
const IGNORED_SPACES = ['Exclusive First Floor Hire', 'Exclusive Whole Venue Hire'];

/** The only iVvy id known up front. Every other space is linked by name the first time it appears in the feed. */
const KNOWN_IDS: Record<string, string> = { 'Abbey Room': '22193' };

export const SEED_SPACES = [
  ...SINGLE_SPACES,
  ...Object.keys(COMBINED).filter((name) => !SINGLE_SPACES.includes(name)),
  ...IGNORED_SPACES,
].map((name) => ({ name, spaceId: KNOWN_IDS[name] ?? null, ignored: IGNORED_SPACES.includes(name) }));

export const SEED_ROOMS = SINGLE_SPACES.map((name) => ({
  name,
  spaceNames: [name, ...Object.keys(COMBINED).filter((space) => space !== name && COMBINED[space].includes(name))],
}));

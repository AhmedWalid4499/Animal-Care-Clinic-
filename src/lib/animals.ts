// The animals in the app are photographs, never drawn or generated. All are CC BY 2.0: the credits below must stay
// reachable in the app (How to use → Photo credits). Cut out from their backgrounds; some recoloured by the Body chart.
// A pet without its own photo shows its species' picture, the same one for every pet of that species.
import credits from './photo-credits.json';
import dog from '../assets/animals/dog.webp';
import cat from '../assets/animals/cat.webp';
import rabbit from '../assets/animals/rabbit.webp';
import bird from '../assets/animals/bird.webp';
import reptile from '../assets/animals/reptile.webp';
import turtle from '../assets/animals/turtle.webp';
import hamster from '../assets/animals/hamster.webp';

export const SPECIES_PHOTO: Record<string, string | undefined> = {
  DOG: dog, CAT: cat, RABBIT: rabbit, BIRD: bird, REPTILE: reptile, TURTLE: turtle, HAMSTER: hamster,
};

export const PHOTO_LICENCE = 'https://creativecommons.org/licenses/by/2.0/';
/** Also listed on the owner page (server/portal.mjs). */
export const PHOTO_CREDITS: { species: string; title: string; by: string; url: string }[] = credits;

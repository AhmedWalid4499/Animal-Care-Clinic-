// The animals in the app are photographs, never drawn or generated. All are CC BY 2.0: the credits below must stay
// reachable in the app (How to use → Photo credits). Cut out from their backgrounds; some recoloured by the Body chart.
// A pet without its own photo shows its species' picture, the same one for every pet of that species.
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
export const PHOTO_CREDITS: { species: string; title: string; by: string; url: string }[] = [
  { species: 'DOG', title: 'Rick 2', by: 'tanakawho', url: 'https://www.flickr.com/photos/28481088@N00/262758945' },
  { species: 'CAT', title: 'cat on a car', by: 'he48', url: 'https://www.flickr.com/photos/hephotos/4149322997' },
  { species: 'RABBIT', title: 'Netherland Dwarf - Brown', by: 'luagh45', url: 'https://www.flickr.com/photos/luagh45/6423077173' },
  { species: 'BIRD', title: 'Mi nuevo niño.... "LIMÓN"', by: 'Fran Silva', url: 'https://www.flickr.com/photos/iscopy/5860368060' },
  { species: 'BIRD', title: '_MG_2472 R', by: 'Saulgrain marcelin Photographie', url: 'https://www.flickr.com/photos/saulgrain-marcelin/16378520384' },
  { species: 'REPTILE', title: 'iguana Iguana iguana', by: 'Paul Asman and Jill Lenoble', url: 'https://www.flickr.com/photos/pauljill/2446949771' },
  { species: 'TURTLE', title: 'Tortoise', by: 'frefran', url: 'https://www.flickr.com/photos/50562790@N00/2110796622' },
  { species: 'HAMSTER', title: '025', by: 'kevin ryder', url: 'https://www.flickr.com/photos/labdog2010/4872446386' },
  { species: 'DOG', title: 'Dingo', by: 'Robert Nyman', url: 'https://www.flickr.com/photos/robertnyman/189597815' },
  { species: 'CAT', title: 'IMG_8116.JPG', by: '準建築人手札網站 Forgemind ArchiMedia', url: 'https://www.flickr.com/photos/eager/5338637323' },
  { species: 'BIRD', title: 'DSC_0887', by: '姐夫 吳', url: 'https://www.flickr.com/photos/50183640@N05/7121077959' },
];

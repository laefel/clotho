import type { RatingValue, RoundMode, ThreadStatus } from '../api-types.js';
import type { Repo, Thread } from '../db/repo.js';
import { findDemo } from './catalog.js';
import type { DemoSpotify } from './fakes.js';

type Track = [artist: string, title: string, why: string, rating?: RatingValue | 'skip', direction?: string];

interface Spec {
  name: string;
  kind: string;
  status: ThreadStatus;
  description?: string;
  rationale?: string;
  prompt?: string;
  notes?: string[];
  rounds?: Array<{ mode: RoundMode; summary: string; tracks: Track[] }>;
  children?: Spec[];
}

const CUMBIA: Spec = {
  name: 'Cumbia',
  kind: 'Seed',
  status: 'seed',
  prompt: 'make me a cumbia playlist',
  description: 'Cumbia across Colombia, Peru and Mexico, old and new.',
  rounds: [
    {
      mode: 'seed',
      summary: 'Mapping the territory: chicha, sonidera, costeña roots and the revival.',
      tracks: [
        ['Los Mirlos', 'La Danza de los Mirlos', 'The Amazon chicha classic', 'up', 'Chicha'],
        ['Celso Piña', 'Cumbia sobre el Río', 'Accordion cumbia from Monterrey', 'up', 'Sonidera'],
        ['Andrés Landero', 'La Pava Congona', 'Rural accordion cumbia, 1972', 'up', 'Costeña'],
        ['Juaneco y su Combo', 'Vacilando con Ayahuasca', 'Pucallpa psych', 'up', 'Chicha'],
        ['Bareto', 'Cariñito', 'Lima band reviving the sound', 'skip', 'Revival'],
        ['Los Ángeles Azules', 'El Listón de Tu Pelo', 'Sweet keyboard cumbia, Iztapalapa', 'up', 'Sonidera'],
        ['Lucho Bermúdez', 'Prende la Vela', 'Big-band cumbia from the golden era', 'up', 'Costeña'],
        ['Chicha Libre', 'Popcorn Andino', 'Brooklyn takes on chicha', 'down', 'Revival'],
      ],
    },
  ],
  children: [
    {
      name: 'Chicha',
      kind: 'Sub-genre',
      status: 'quiet',
      description: 'Peruvian cumbia with surf guitar, organ and Amazon roots.',
      rationale: 'You liked both Los Mirlos and Juaneco in the first round.',
      notes: ['Love the organ. Less of the slick, polished production.'],
      rounds: [
        {
          mode: 'first',
          summary: 'From the jungle to Lima.',
          tracks: [
            ['Los Destellos', 'Elsa', 'The Lima side: surf guitar driving the cumbia', 'down'],
            ['Los Shapis', 'El Aguajal', 'Andean melodies over chicha, from Huancayo', 'up'],
            ['Chacalón y la Nueva Crema', 'Soy Provinciano', 'The migrant anthem of Lima chicha', 'down'],
            ['Juaneco y su Combo', 'Mujer Hilandera', 'A slower, darker Juaneco cut', 'up'],
            ['Los Mirlos', 'Sonido Amazónico', 'An Amazon anthem later bands cover', 'up'],
          ],
        },
      ],
      children: [
        {
          name: 'Amazonian originals',
          kind: 'Region',
          status: 'active',
          description: 'Jungle chicha from Iquitos, Pucallpa and Moyobamba, mostly 1970s.',
          rationale: 'Your Chicha likes all came from Amazon bands.',
          rounds: [
            {
              mode: 'first',
              summary: 'Iquitos and Moyobamba in the 70s.',
              tracks: [
                ["Los Wembler's de Iquitos", 'Lamento del Yacuruna', 'Guitar-led jungle chicha from 1975', 'up'],
                ['Ranil', 'La Tuctuructia', 'Ranil y su Conjunto Tropical, 1974', 'up'],
                ['Los Mirlos', 'El Milagro Verde', 'Los Mirlos beyond the big hits'],
                ["Los Wembler's de Iquitos", 'Un Silbido Amoroso', 'From their 1978 album Fiebre en la selva', 'up'],
                ['Ranil', 'Vuelo a Saturno', 'Ranil at his spaciest'],
                ['Los Mirlos', 'Tómalo y Dámelo', 'An album cut from 1977', 'down'],
              ],
            },
          ],
          children: [
            {
              name: "Juaneco's orbit",
              kind: 'Artist orbit',
              status: 'active',
              description: 'Juaneco y su Combo deep cuts first, then the bands around them and the ones they shaped.',
              rationale: 'You liked two Juaneco tracks.',
              rounds: [
                {
                  mode: 'first',
                  summary: 'Deep cuts, then who they shaped.',
                  tracks: [
                    ['Juaneco y su Combo', 'Ya Se Ha Muerto Mi Abuelo', 'Their best-known song; the orbit starts here', 'up'],
                    ['Juaneco y su Combo', 'Me Robaron Mi Runa Mula', 'Amazon folklore set to cumbia'],
                    ['Juaneco y su Combo', 'Linda Nena', 'A sweeter deep cut'],
                    ['Juaneco y su Combo', 'A la Fiesta de San Juan', "For the Amazon's San Juan festival"],
                    ['Bareto', 'Ya Se Ha Muerto Mi Abuelo', "Lima band Bareto's 2008 cover"],
                  ],
                },
              ],
            },
            {
              name: 'Iquitos bands',
              kind: 'City',
              status: 'proposed',
              description: 'Bands from Iquitos, the jungle city at the heart of Amazon chicha.',
              rationale: "You liked both Ranil and Los Wembler's, and both came out of Iquitos.",
            },
          ],
        },
        {
          name: 'Chicha revival',
          kind: 'Era',
          status: 'proposed',
          description: 'Newer bands playing the old sound.',
          rationale: 'Newer bands playing the old sound, from Lima to Brooklyn.',
        },
      ],
    },
    {
      name: 'Sonidera',
      kind: 'Sub-genre',
      status: 'active',
      description: 'Mexican cumbia from the sound-system dances.',
      rationale: 'You liked Celso Piña and Los Ángeles Azules.',
      rounds: [{ mode: 'first', summary: 'Monterrey to Matamoros.', tracks: [['Rigo Tovar', 'Mi Matamoros Querido', 'Border cumbia with rock guitar', 'up']] }],
    },
    {
      name: 'Costeña roots',
      kind: 'Region',
      status: 'active',
      description: "Colombia's Caribbean coast: accordion and big band.",
      rationale: 'You liked Landero and Bermúdez.',
      rounds: [{ mode: 'first', summary: 'Accordion and big band.', tracks: [['Aniceto Molina', 'El Campanero', 'Bright accordion; a bridge to Mexican cumbia']] }],
    },
    { name: 'Digital cumbia', kind: 'Sub-genre', status: 'paused', description: 'Electronic cumbia. Paused after a lukewarm round.' },
    { name: 'Villera', kind: 'Sub-genre', status: 'dropped', description: 'Argentine cumbia villera. Dropped after round 1.' },
  ],
};

const ETHIO: Spec = {
  name: 'Ethio-jazz',
  kind: 'Seed',
  status: 'seed',
  prompt: 'ethio-jazz',
  description: 'Ethiopian jazz and groove, from 1960s Addis to now.',
  rounds: [
    {
      mode: 'seed',
      summary: 'Mulatu, the Addis singers and the sax.',
      tracks: [
        ['Mulatu Astatke', 'Yèkèrmo Sèw', 'The vibraphone theme that defines Ethio-jazz', 'up', 'Mulatu'],
        ['Mahmoud Ahmed', 'Erè Mèla Mèla', 'Title track of Éthiopiques vol. 7', 'up', 'Swinging Addis'],
        ['Mulatu Astatke', 'Yègellé Tezeta', 'Late-1960s Mulatu', 'up', 'Mulatu'],
        ['Alemayehu Eshete', 'Tchero Adari Negn', 'From Éthiopiques vol. 8', 'up', 'Swinging Addis'],
      ],
    },
  ],
  children: [
    {
      name: "Mulatu's orbit",
      kind: 'Artist orbit',
      status: 'active',
      description: "Mulatu Astatke's own records first, then his later collaborations.",
      rationale: 'You liked both Mulatu tracks.',
      rounds: [
        {
          mode: 'first',
          summary: 'From Mulatu of Ethiopia to the Heliocentrics.',
          tracks: [
            ['Mulatu Astatke', 'Mulatu', 'Title track of Mulatu of Ethiopia (1972)', 'up'],
            ['Mulatu Astatke', 'Cha Cha', 'His 2009 album with The Heliocentrics', 'up'],
            ['Mulatu Astatke', 'Addis Black Widow', 'Another cut from the same album'],
            ['Mulatu Astatke', "Mulatu's Mood", 'From Mulatu Steps Ahead (2010)'],
          ],
        },
      ],
    },
    {
      name: 'Swinging Addis',
      kind: 'Era',
      status: 'quiet',
      description: 'Addis Ababa singers and bands of the late 1960s and 70s.',
      notes: ['More horns, less synth.'],
      rounds: [
        {
          mode: 'first',
          summary: 'The singers and the sax.',
          tracks: [
            ['Getatchew Mekurya', 'Almaz Yèharèrwa', 'Sax in place of a singer, from 1972', 'up'],
            ['Tilahun Gessesse', 'Fikir Lebichaye', "One of the era's best-loved voices", 'down'],
          ],
        },
      ],
      children: [
        {
          name: 'Tizita',
          kind: 'Song form',
          status: 'active',
          description: 'One song form, many versions: the Ethiopian ballad of memory and longing.',
          rounds: [
            {
              mode: 'first',
              summary: 'Three takes on tizita.',
              tracks: [
                ['Mahmoud Ahmed', 'Tezeta', 'A 1970s vocal take', 'up'],
                ['Mulatu Astatke', 'Tezeta', 'His instrumental version of the same form'],
                ['Hailu Mergia', 'Tezeta', 'The Walias Band version, keyboard up front'],
              ],
            },
          ],
        },
        {
          name: 'Éthiopiques series',
          kind: 'Label',
          status: 'proposed',
          description: 'Working through the Éthiopiques reissue series.',
          rationale: 'Most of your likes here come from the Éthiopiques reissues.',
        },
      ],
    },
    { name: 'New Ethio-jazz', kind: 'Era', status: 'paused', description: 'Recent bands playing the sound. Paused after a lukewarm round.' },
  ],
};

let planted = 0;

function plant(repo: Repo, spotify: DemoSpotify, userId: number, spec: Spec, parent: Thread | null): void {
  const thread = repo.createThread({
    variant: parent ? (planted++ % 2 ? 'leads' : 'control') : null,
    userId,
    parentId: parent?.id ?? null,
    name: spec.name,
    kind: spec.kind,
    status: spec.status,
    description: spec.description,
    rationale: spec.rationale,
    prompt: spec.prompt,
  });
  for (const note of spec.notes ?? []) repo.addNote(userId, thread.id, note);
  for (const r of spec.rounds ?? []) {
    const round = repo.createRound(thread.id, r.mode);
    const tracks = r.tracks.map(([artist, title, why, , direction]) => ({ track: findDemo(artist, title), why, direction }));
    repo.setRoundTracks(round.id, tracks);
    const uri = `spotify:playlist:demo-r${round.id}`;
    spotify.registerPlaylist(uri, tracks.map((t) => t.track.uri));
    repo.updateRound(round.id, { status: 'ready', summary: r.summary, playlistUri: uri });
    r.tracks.forEach(([artist, title, , rating]) => {
      if (!rating) return;
      const id = findDemo(artist, title).id;
      repo.setRating(userId, round.id, id, rating === 'skip' ? 'down' : rating, rating === 'skip' ? 'skip' : 'tap');
    });
  }
  for (const child of spec.children ?? []) plant(repo, spotify, userId, child, thread);
}

export function plantDemoTree(repo: Repo, spotify: DemoSpotify, userId: number): void {
  plant(repo, spotify, userId, ETHIO, null);
  plant(repo, spotify, userId, CUMBIA, null);
}

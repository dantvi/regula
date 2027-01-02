import type { Turn } from "@regula/rag";
import type { ExpectedSource } from "./questions";

export interface FollowUp {
  history: Turn[];
  question: string;
  /** What the search should find */
  source: ExpectedSource;
}

const CRANE: Turn = {
  question: "Hur ofta måste en kran besiktigas?",
  answer:
    "En kran ska genomgå återkommande besiktning var 12:e månad. Det krävs också montagebesiktning.",
};
const MOBILE_CRANE: Turn = {
  question: "Och en mobilkran?",
  answer:
    "Även en mobilkran ska besiktigas var 12:e månad, men den behöver ingen montagebesiktning.",
};
const ACETONE: Turn = {
  question: "Vad är gränsvärdet för aceton?",
  answer:
    "Nivågränsvärdet är 250 ppm och korttidsgränsvärdet 500 ppm. Korttidsvärdet är vägledande.",
};
const NOISE: Turn = {
  question: "Hur högt buller får man utsättas för?",
  answer:
    "Den dagliga bullerexponeringen får vara högst 85 dB, med hänsyn till hörselskyddens dämpning.",
};
const SCREEN: Turn = {
  question: "Måste synen undersökas vid bildskärmsarbete?",
  answer:
    "Arbetsgivaren ska erbjuda synundersökning till den som normalt arbetar vid bildskärm mer än en timme under arbetsdagen.",
};
const TOILET: Turn = {
  question: "Ska det finnas toalett på arbetsplatsen?",
  answer:
    "Ja, det ska finnas tillräckligt många toaletter och tvättställ i närheten av arbetet.",
};

/** Questions that depend on the conversation, and a few that do not. */
export const FOLLOW_UPS: FollowUp[] = [
  {
    history: [CRANE],
    question: "Och en bakgavellyft?",
    source: {
      identifier: "AFS 2023:11",
      section: "Bilaga 12",
      content: /Tabell 16[\s\S]*Bakgavellyft/,
    },
  },
  {
    history: [CRANE, MOBILE_CRANE],
    question: "Hiss då?",
    source: {
      identifier: "AFS 2023:11",
      section: "Bilaga 12",
      content: /Tabell 16[\s\S]*Hiss\n/,
    },
  },
  {
    history: [CRANE, MOBILE_CRANE],
    question: "Vad kostar det om man struntar i det?",
    source: {
      identifier: "AFS 2023:11",
      section: "4 §",
      content: /bilaga 12[\s\S]*sanktionsavgift/,
    },
  },
  {
    history: [ACETONE],
    question: "Och ammoniak?",
    source: { identifier: "AFS 2023:14", content: /Ämne: Ammoniak\n/ },
  },
  {
    history: [ACETONE],
    question: "Hur lång tid gäller det högre värdet för?",
    source: {
      identifier: "AFS 2023:14",
      section: "5 §",
      content: /Begrepp: Korttidsgränsvärde/,
    },
  },
  {
    history: [
      {
        question: "Vilken riskklass har salmonella?",
        answer: "De flesta har riskklass 2, men Salmonella typhi har 3.",
      },
    ],
    question: "Ebola då?",
    source: {
      identifier: "AFS 2023:10",
      section: "Bilaga 7",
      content: /Ebolavirus/,
    },
  },
  {
    history: [NOISE],
    question: "När måste jag få sådana av arbetsgivaren?",
    source: {
      identifier: "AFS 2023:10",
      section: "13 §",
      content: /tillgång till hörselskydd/,
    },
  },
  {
    history: [NOISE],
    question: "Ska de kolla hur jag hör också?",
    source: {
      identifier: "AFS 2023:10",
      section: "15 §",
      content: /hörselundersökning/,
    },
  },
  {
    history: [
      {
        question: "Behöver truckförare utbildning?",
        answer:
          "Föraren ska ha dokumenterade teoretiska och praktiska kunskaper för att använda trucken säkert.",
      },
    ],
    question: "Räcker det, eller behövs något papper från chefen?",
    source: {
      identifier: "AFS 2023:11",
      section: "17 §",
      content: /truck[\s\S]*skriftligt tillstånd/,
    },
  },
  {
    history: [SCREEN],
    question: "Vem betalar glasögonen?",
    source: {
      identifier: "AFS 2023:11",
      section: "14 §",
      content: /bekosta glasögon/,
    },
  },
  {
    history: [SCREEN],
    question: "Gäller det även om jag jobbar hemma?",
    source: {
      identifier: "AFS 2023:11",
      section: "1 §",
      content: /egna hemmet/,
    },
  },
  {
    history: [TOILET],
    question: "Hur många behövs om vi är 40?",
    source: {
      identifier: "AFS 2023:12",
      section: "56 §",
      content: /15-tal arbetstagare/,
    },
  },
  {
    history: [TOILET],
    question: "Och dusch?",
    source: {
      identifier: "AFS 2023:12",
      content: /normalt finnas dusch|tillgång till dusch/,
    },
  },
  {
    history: [
      {
        question: "Måste arbetsgivaren ha en arbetsmiljöpolicy?",
        answer: "Ja, alla arbetsgivare ska ha en arbetsmiljöpolicy.",
      },
    ],
    question: "Måste den vara skriftlig?",
    source: {
      identifier: "AFS 2023:1",
      section: "7 §",
      content: /skriftlig/,
    },
  },
  {
    history: [
      {
        question: "Får man arbeta ensam?",
        answer:
          "Ja, men arbetet ska ordnas så att den som arbetar ensam inte löper större risk att skadas.",
      },
    ],
    question: "När är det helt förbjudet?",
    source: {
      identifier: "AFS 2023:2",
      section: "7 §",
      content:
        /nsamarbete[\s\S]*godtagbar säkerhet|godtagbar säkerhet[\s\S]*nsamarbete/,
    },
  },
  {
    history: [
      {
        question: "Får en gravid anställd arbeta med bly?",
        answer: "Nej, inte om arbetet kan leda till att bly tas upp i kroppen.",
      },
    ],
    question: "Och när hon ammar?",
    source: {
      identifier: "AFS 2023:2",
      section: "9 §",
      content: /bly/,
    },
  },
  // Complete by themselves, so the conversation must not get in the way
  {
    history: [CRANE, MOBILE_CRANE],
    question: "Vad är gränsvärdet för asbest?",
    source: { identifier: "AFS 2023:14", content: /Ämne: Asbest/ },
  },
  {
    history: [NOISE],
    question: "Vilken temperatur ska det vara på kontoret?",
    source: {
      identifier: "AFS 2023:12",
      section: "16 §",
      content: /termiskt? klimat/,
    },
  },
];

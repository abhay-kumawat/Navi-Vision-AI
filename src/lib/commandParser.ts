import type { FindCommandParsed, FindSearchMethod } from '../types';

const SYNONYM_MAP: Record<string, { canonical: string; queries: string[]; category: string; coco: boolean }> = {
  phone: { canonical: 'mobile phone', queries: ['mobile phone'], category: 'electronics', coco: true },
  'cell phone': { canonical: 'mobile phone', queries: ['mobile phone'], category: 'electronics', coco: true },
  cellphone: { canonical: 'mobile phone', queries: ['mobile phone'], category: 'electronics', coco: true },
  smartphone: { canonical: 'mobile phone', queries: ['mobile phone'], category: 'electronics', coco: true },
  mobile: { canonical: 'mobile phone', queries: ['mobile phone'], category: 'electronics', coco: true },
  'mobile phone': { canonical: 'mobile phone', queries: ['mobile phone'], category: 'electronics', coco: true },
  'water bottle': { canonical: 'water bottle', queries: ['water bottle', 'bottle'], category: 'personal', coco: true },
  bottle: { canonical: 'bottle', queries: ['bottle', 'water bottle'], category: 'kitchen', coco: true },
  laptop: { canonical: 'laptop', queries: ['laptop'], category: 'electronics', coco: true },
  keys: { canonical: 'keys', queries: ['keys'], category: 'personal', coco: false },
  key: { canonical: 'keys', queries: ['keys'], category: 'personal', coco: false },
  wallet: { canonical: 'wallet', queries: ['wallet'], category: 'personal', coco: false },
  purse: { canonical: 'purse', queries: ['purse', 'handbag'], category: 'personal', coco: true },
  bag: { canonical: 'backpack', queries: ['backpack', 'handbag', 'office bag', 'purse'], category: 'personal', coco: true },
  backpack: { canonical: 'backpack', queries: ['backpack', 'office bag'], category: 'personal', coco: true },
  handbag: { canonical: 'handbag', queries: ['handbag', 'purse'], category: 'personal', coco: true },
  glasses: { canonical: 'spectacles', queries: ['spectacles', 'eyeglasses', 'sunglasses'], category: 'personal', coco: false },
  eyeglasses: { canonical: 'spectacles', queries: ['spectacles', 'eyeglasses'], category: 'personal', coco: false },
  spectacles: { canonical: 'spectacles', queries: ['spectacles'], category: 'personal', coco: false },
  sunglasses: { canonical: 'sunglasses', queries: ['sunglasses', 'spectacles'], category: 'personal', coco: false },
  book: { canonical: 'book', queries: ['book'], category: 'study', coco: true },
  notebook: { canonical: 'notebook', queries: ['notebook', 'book'], category: 'study', coco: true },
  pen: { canonical: 'pen', queries: ['pen'], category: 'study', coco: false },
  chair: { canonical: 'chair', queries: ['chair'], category: 'home', coco: true },
  table: { canonical: 'table', queries: ['table'], category: 'home', coco: true },
  desk: { canonical: 'table', queries: ['table'], category: 'home', coco: true },
  cup: { canonical: 'cup', queries: ['cup', 'mug'], category: 'kitchen', coco: true },
  mug: { canonical: 'mug', queries: ['mug', 'cup'], category: 'kitchen', coco: false },
  shoes: { canonical: 'shoes', queries: ['shoes'], category: 'personal', coco: false },
  shoe: { canonical: 'shoes', queries: ['shoes'], category: 'personal', coco: false },
  remote: { canonical: 'tv remote', queries: ['tv remote'], category: 'electronics', coco: true },
  'tv remote': { canonical: 'tv remote', queries: ['tv remote'], category: 'electronics', coco: true },
  headphones: { canonical: 'headphones', queries: ['headphones', 'earphones'], category: 'electronics', coco: false },
  earphones: { canonical: 'earphones', queries: ['earphones', 'headphones'], category: 'electronics', coco: false },
  earbuds: { canonical: 'earphones', queries: ['earphones', 'headphones'], category: 'electronics', coco: false },
  watch: { canonical: 'wristwatch', queries: ['wristwatch'], category: 'personal', coco: false },
  wristwatch: { canonical: 'wristwatch', queries: ['wristwatch'], category: 'personal', coco: false },
  keyboard: { canonical: 'keyboard', queries: ['keyboard'], category: 'electronics', coco: true },
  mouse: { canonical: 'mouse', queries: ['mouse'], category: 'electronics', coco: true },
  umbrella: { canonical: 'umbrella', queries: ['umbrella'], category: 'personal', coco: true },
  clock: { canonical: 'clock', queries: ['clock'], category: 'home', coco: true },
  person: { canonical: 'person', queries: ['person'], category: 'people', coco: true },
  medicine: { canonical: 'medicine bottle', queries: ['medicine bottle', 'medicine box'], category: 'healthcare', coco: false },
  'medicine bottle': { canonical: 'medicine bottle', queries: ['medicine bottle'], category: 'healthcare', coco: false },
};

const PREFIX_RE = /^(?:hey\s+navi(?:vision)?|ok\s+navi(?:vision)?|navi(?:vision)?|hi\s+navi)\b[\s,:-]*/i;
const ACTION_RE =
  /^(?:can\s+you|could\s+you|please|would\s+you)?\s*(?:where\s+did\s+i\s+(?:last\s+)?(?:see|leave|put)|where\s+(?:is|are|was|were)|have\s+you\s+seen|look\s+for|search\s+for|find\s+out|locate|find|check\s+for|show\s+me|spot)\b\s*/i;
const DET_RE = /^(?:for\s+)?(?:my|the|a|an|any|some)\b\s*/i;
const SUFFIX_RE = /\s*(?:right\s+now|around\s+here|in\s+front\s+of\s+me|in\s+the\s+room|around\s+me|please|[?.!])+$/i;

export function parseFindCommandLocal(command: string, forcedMethod?: FindSearchMethod): FindCommandParsed {
  const rawCommand = command.trim();
  const low = rawCommand.toLowerCase();

  const isMemory =
    low.includes('last see') ||
    low.includes('last saw') ||
    low.includes('last seen') ||
    low.includes('did i leave') ||
    low.includes('did i put') ||
    low.includes('have you seen') ||
    low.includes('was my') ||
    low.includes('left my') ||
    low.includes('memory');

  const method: FindSearchMethod = forcedMethod ?? (isMemory ? 'memory' : 'live');

  let cleaned = rawCommand;
  for (let i = 0; i < 3; i++) {
    cleaned = cleaned.replace(PREFIX_RE, '').trim();
    cleaned = cleaned.replace(ACTION_RE, '').trim();
    cleaned = cleaned.replace(DET_RE, '').trim();
  }
  cleaned = cleaned.replace(SUFFIX_RE, '').replace(/^[\s.,!?'"-]+|[\s.,!?'"-]+$/g, '');
  const phrase = cleaned.replace(/\s+/g, ' ').trim().toLowerCase();

  if (!phrase) {
    return {
      rawCommand,
      method,
      targetObject: '',
      displayName: '',
      category: 'custom',
      searchQueries: [],
      cocoSupported: false,
    };
  }

  const exact = SYNONYM_MAP[phrase];
  if (exact) {
    return {
      rawCommand,
      method,
      targetObject: exact.canonical,
      displayName: phrase,
      category: exact.category,
      searchQueries: exact.queries,
      cocoSupported: exact.coco,
    };
  }

  // Partial word match (e.g. "black wallet" -> ["black wallet", "wallet"])
  for (const key of Object.keys(SYNONYM_MAP).sort((a, b) => b.length - a.length)) {
    if (new RegExp(`\\b${key}\\b`, 'i').test(phrase)) {
      const info = SYNONYM_MAP[key];
      const queries = Array.from(new Set([phrase, ...info.queries])).slice(0, 4);
      return {
        rawCommand,
        method,
        targetObject: info.canonical,
        displayName: phrase,
        category: info.category,
        searchQueries: queries,
        cocoSupported: info.coco,
      };
    }
  }

  return {
    rawCommand,
    method,
    targetObject: phrase,
    displayName: phrase,
    category: 'custom',
    searchQueries: [phrase],
    cocoSupported: false,
  };
}

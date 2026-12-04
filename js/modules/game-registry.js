/**
 * Ari-Navidad 25-Minigame Catalog & Plug-and-Play Registry
 * ---------------------------------------------------------------------------
 * Central catalog for all 25 interactive Twitch-chat Christmas minigames.
 * - Games 01-05 map seamlessly to the existing legacy views (minigame1..5).
 * - Games 06-25 are pre-structured for plug-and-play registration via
 *   gameRegistry.register(id, GameClass) and run cleanly inside GameHost.
 * - Every game relies strictly on plain-text chat words (zero ! / commands).
 */

export const GAME_CATALOG = [
  // =========================================================================
  // EXISTING GAMES 01 - 05 (LEGACY VIEWS PRESERVED 100%)
  // =========================================================================
  {
    id: 'game-01',
    number: 1,
    legacyViewKey: 'minigame1',
    title: 'Adivina la Canción',
    subtitle: 'Navideña',
    icon: '💿',
    category: 'Musical',
    accent: 'pink',
    implemented: true,
    chatMode: 'Escribe A, B, C, D o el título de la canción',
    description: 'Escucha el hit navideño en sintetizador Vice City y acierta al menos 10 de 20 canciones antes de que termine el tiempo.',
    keywords: ['a', 'b', 'c', 'd', 'jingle bells', 'navidad']
  },
  {
    id: 'game-02',
    number: 2,
    legacyViewKey: 'minigame2',
    title: 'Karaoke Navideño',
    subtitle: 'Vice City',
    icon: '🎤',
    category: 'Musical',
    accent: 'cyan',
    implemented: true,
    chatMode: 'Escribe la palabra oculta del villancico',
    description: 'Descifra la palabra censurada en 20 rondas con ventana anti-delay para el chat. ¡El líder gana la tirada!',
    keywords: ['navidad', 'estrella', 'nieve', 'belen']
  },
  {
    id: 'game-03',
    number: 3,
    legacyViewKey: 'minigame3',
    title: 'Winterfest Emoji',
    subtitle: 'Enigma',
    icon: '🔮',
    category: 'Palabras & Chat',
    accent: 'gold',
    implemented: true,
    chatMode: 'Escribe la película o tradición de los emojis',
    description: 'Descifra los 25 enigmas de emojis navideños. ¡El más rápido y certero lidera y gana la tirada!',
    keywords: ['grinch', 'reno', 'regalo', 'trineo']
  },
  {
    id: 'game-04',
    number: 4,
    legacyViewKey: 'minigame4',
    title: 'Atraco del Grinch',
    subtitle: 'Radio Leonida',
    icon: '🚨',
    category: 'Palabras & Chat',
    accent: 'pink',
    implemented: true,
    chatMode: 'Escribe el sospechoso o la letra A-D',
    description: 'Sintoniza la radio de Leonida y resuelve 25 casos contrarreloj. ¡Premio a los mejores reflejos y aciertos!',
    keywords: ['grinch', 'elfo', 'santa', 'duende']
  },
  {
    id: 'game-05',
    number: 5,
    legacyViewKey: 'minigame5',
    title: 'Twitch Anagrama',
    subtitle: 'Showdown',
    icon: '🔤',
    category: 'Palabras & Chat',
    accent: 'cyan',
    implemented: true,
    chatMode: 'Ordena las letras y escribe la palabra',
    description: 'Ordena las 25 palabras de neón desordenadas al ritmo del chat. ¡Gana el más veloz con más aciertos!',
    keywords: ['reno', 'nieve', 'trineo', 'turron', 'regalo']
  },

  // =========================================================================
  // NEW ARCADE / CANVAS / CHAT GAMES 06 - 25 (READY FOR PLUG-AND-PLAY)
  // =========================================================================
  {
    id: 'game-06',
    number: 6,
    title: 'Carrera de Trineos',
    subtitle: 'Neón',
    icon: '🛷',
    category: 'Arcade Canvas',
    accent: 'cyan',
    implemented: false,
    chatMode: 'Palabras de maniobra en tiempo real',
    chatHint: 'Escribe izquierda, derecha, salta o turbo para pilotar el trineo en comunidad.',
    description: 'Pilota el trineo de Santa por la autopista de Vice City esquivando ventiscas con los impulsos del chat.',
    keywords: ['izquierda', 'derecha', 'salta', 'turbo']
  },
  {
    id: 'game-07',
    number: 7,
    title: 'Batalla de Nieve',
    subtitle: 'Arena',
    icon: '❄️',
    category: 'Acción Chat',
    accent: 'pink',
    implemented: false,
    chatMode: 'Acciones rápidas por palabras del chat',
    chatHint: 'Lanza bolas de nieve o levanta escudos escribiendo lanzar, escudo, hielo o fuego.',
    description: 'Duelo helado en Canvas donde las palabras del chat cargan lanzamientos, escudos y súper ventiscas.',
    keywords: ['lanzar', 'escudo', 'hielo', 'fuego']
  },
  {
    id: 'game-08',
    number: 8,
    title: 'Árbol Cooperativo',
    subtitle: 'Vicefest',
    icon: '🎄',
    category: 'Festivo',
    accent: 'gold',
    implemented: false,
    chatMode: 'Decora el árbol con palabras de adornos',
    chatHint: 'Escribe bola, luz, estrella, regalo o lazo para colgar adornos con tu nombre.',
    description: 'Todo el chat decora un abeto gigante de neón antes de la cuenta atrás de Nochebuena.',
    keywords: ['bola', 'estrella', 'luz', 'regalo', 'lazo']
  },
  {
    id: 'game-09',
    number: 9,
    title: 'Lluvia de Regalos',
    subtitle: 'Express',
    icon: '🎁',
    category: 'Arcade Canvas',
    accent: 'gold',
    implemented: false,
    chatMode: 'Control colectivo del saco de regalos',
    chatHint: 'Mueve el saco con izquierda, derecha, correr o activa iman para atrapar regalos dorados.',
    description: 'Atrapa paquetes legendarios cayendo del cielo mientras evitas trozos de carbón de Mamá Noel.',
    keywords: ['izquierda', 'derecha', 'iman', 'correr']
  },
  {
    id: 'game-10',
    number: 10,
    title: 'Refugio Ventisca',
    subtitle: 'Supervivencia',
    icon: '🔥',
    category: 'Supervivencia',
    accent: 'pink',
    implemented: false,
    chatMode: 'Mantén el calor de la cabaña con palabras',
    chatHint: 'Escribe leña, fuego, cafe, manta o cerrar para resistir las oleadas polares.',
    description: 'Mantén encendida la chimenea de Leonida frente a una tormenta ártica coordinando recursos con el chat.',
    keywords: ['fuego', 'lena', 'cafe', 'manta']
  },
  {
    id: 'game-11',
    number: 11,
    title: 'Pinball Polo Norte',
    subtitle: 'Neón',
    icon: '🪩',
    category: 'Arcade Canvas',
    accent: 'cyan',
    implemented: false,
    chatMode: 'Flippers y bumpers activados por palabras',
    chatHint: 'Escribe izq, der, golpe o turbo para disparar los flippers y multiplicar puntos.',
    description: 'Mesa de pinball navideña con física Canvas, luces parpadeantes y combos activados por el chat.',
    keywords: ['izq', 'der', 'golpe', 'turbo']
  },
  {
    id: 'game-12',
    number: 12,
    title: 'Horno de Jengibre',
    subtitle: 'Chef Chat',
    icon: '🍪',
    category: 'Estrategia',
    accent: 'gold',
    implemented: false,
    chatMode: 'Ingredientes pedidos en tiempo real',
    chatHint: 'Completa cada pedido escribiendo harina, cacao, azucar, horno o glaseado.',
    description: 'Prepara oleadas de galletas navideñas combinando los ingredientes exactos que dicta el chat.',
    keywords: ['harina', 'cacao', 'azucar', 'horno', 'glaseado']
  },
  {
    id: 'game-13',
    number: 13,
    title: 'Escalada Helada',
    subtitle: 'Cumbre',
    icon: '🏔️',
    category: 'Supervivencia',
    accent: 'cyan',
    implemented: false,
    chatMode: 'Palabras de escalada y agarre',
    chatHint: 'Escribe subir, saltar, pico o cuerda para escalar la montaña nevada antes de la avalancha.',
    description: 'Sube una montaña vertical en Canvas con agarres sincronizados por las palabras del chat.',
    keywords: ['subir', 'saltar', 'pico', 'cuerda']
  },
  {
    id: 'game-14',
    number: 14,
    title: 'Defensa del Taller',
    subtitle: 'Elfos TD',
    icon: '🛡️',
    category: 'Estrategia',
    accent: 'pink',
    implemented: false,
    chatMode: 'Despliega defensas con palabras tácticas',
    chatHint: 'Escribe torre, hielo, rayo o reparar para frenar a los robots traviesos del Grinch.',
    description: 'Protege el taller de regalos construyendo y mejorando torres de neón mediante votos del chat.',
    keywords: ['torre', 'hielo', 'rayo', 'reparar']
  },
  {
    id: 'game-15',
    number: 15,
    title: 'Pesca en Hielo',
    subtitle: 'Lago Neón',
    icon: '🎣',
    category: 'Festivo',
    accent: 'cyan',
    implemented: false,
    chatMode: 'Timing de caña dirigido por el chat',
    chatHint: 'Escribe lanzar, cebo, tirar o subir cuando pique un tesoro navideño bajo el hielo.',
    description: 'Pesca premios míticos, botas viejas y cofres congelados bajo el lago helado de Vice City.',
    keywords: ['lanzar', 'cebo', 'tirar', 'subir']
  },
  {
    id: 'game-16',
    number: 16,
    title: 'Elfos vs Grinch',
    subtitle: 'Tira y Afloja',
    icon: '⚔️',
    category: 'Acción Chat',
    accent: 'gold',
    implemented: false,
    chatMode: 'Batalla de frecuencia de palabras en vivo',
    chatHint: 'Apoya tu bando escribiendo elfo / santa contra grinch / carbon.',
    description: 'Guerra de cuerda en directo: cada palabra del chat suma fuerza física a uno de los dos bandos.',
    keywords: ['elfo', 'santa', 'grinch', 'carbon']
  },
  {
    id: 'game-17',
    number: 17,
    title: 'Ritmo Campanas',
    subtitle: 'Synthwave',
    icon: '🔔',
    category: 'Musical',
    accent: 'pink',
    implemented: false,
    chatMode: 'Carriles de colores al compás musical',
    chatHint: 'Golpea las notas de neón escribiendo rosa, cian, oro o verde al ritmo.',
    description: 'Carriles musicales estilo arcade donde el chat acierta notas luminosas para mantener el combo.',
    keywords: ['rosa', 'cian', 'oro', 'verde']
  },
  {
    id: 'game-18',
    number: 18,
    title: 'Laberinto Neón',
    subtitle: 'Escape',
    icon: '🧭',
    category: 'Estrategia',
    accent: 'cyan',
    implemented: false,
    chatMode: 'Navegación colectiva por puntos cardinales',
    chatHint: 'Guía al duende hacia la salida escribiendo norte, sur, este u oeste.',
    description: 'El chat decide en vivo el rumbo dentro de un laberinto navideño lleno de portales y atajos.',
    keywords: ['norte', 'sur', 'este', 'oeste']
  },
  {
    id: 'game-19',
    number: 19,
    title: 'Subasta de Regalos',
    subtitle: 'VIP Leonida',
    icon: '💎',
    category: 'Palabras & Chat',
    accent: 'gold',
    implemented: false,
    chatMode: 'Pujas y hype por palabras en directo',
    chatHint: 'Escribe pujar, subir, oro o pasar para ganar cajas misteriosas navideñas.',
    description: 'Puja con fichas virtuales por cajas sorpresa: pueden contener trofeos míticos o puro carbón.',
    keywords: ['pujar', 'subir', 'oro', 'pasar']
  },
  {
    id: 'game-20',
    number: 20,
    title: 'Lluvia de Carbón',
    subtitle: 'Typing Shooter',
    icon: '☄️',
    category: 'Acción Chat',
    accent: 'pink',
    implemented: false,
    chatMode: 'Destruye meteoritos escribiendo su palabra',
    chatHint: 'Escribe exactamente la palabra navideña que lleva cada meteorito antes de que impacte.',
    description: 'Shooter espacial en Canvas: cada meteorito de carbón cae con una palabra que el chat debe escribir para destruirlo.',
    keywords: ['estrella', 'reno', 'trineo', 'chimenea', 'nieve']
  },
  {
    id: 'game-21',
    number: 21,
    title: 'Patinaje Vicefest',
    subtitle: 'Combos',
    icon: '⛸️',
    category: 'Arcade Canvas',
    accent: 'cyan',
    implemented: false,
    chatMode: 'Encadena acrobacias con palabras clave',
    chatHint: 'Pide trucos escribiendo giro, salto, doble o pose para subir la nota del jurado.',
    description: 'Coreografía sobre hielo de neón con estelas brillantes y puntuación de estilo en tiempo real.',
    keywords: ['giro', 'salto', 'doble', 'pose']
  },
  {
    id: 'game-22',
    number: 22,
    title: 'Fábrica Express',
    subtitle: 'Cinta Turbo',
    icon: '📦',
    category: 'Estrategia',
    accent: 'gold',
    implemented: false,
    chatMode: 'Clasifica paquetes por color de papel',
    chatHint: 'Envía cada caja a su cinta escribiendo rojo, verde, azul o dorado.',
    description: 'Cinta transportadora frenética en el taller de Santa donde el chat clasifica regalos sin fallos.',
    keywords: ['rojo', 'verde', 'azul', 'dorado']
  },
  {
    id: 'game-23',
    number: 23,
    title: 'Reno Perdido',
    subtitle: 'Radar Polar',
    icon: '🦌',
    category: 'Supervivencia',
    accent: 'cyan',
    implemented: false,
    chatMode: 'Explora la cuadrícula nevada por voz del chat',
    chatHint: 'Mueve el trineo radar con arriba, abajo, izquierda, derecha o radar.',
    description: 'Encuentra a Rodolfo oculto entre la niebla ártica siguiendo señales calientes/frías del radar.',
    keywords: ['arriba', 'abajo', 'izquierda', 'derecha', 'radar']
  },
  {
    id: 'game-24',
    number: 24,
    title: 'Fuegos Nochebuena',
    subtitle: 'Pirotecnia',
    icon: '🎆',
    category: 'Festivo',
    accent: 'pink',
    implemented: false,
    chatMode: 'Lanza espectáculos con palabras festivas',
    chatHint: 'Escribe cohete, estrella, corazon, oro o boom para iluminar el cielo de Leonida.',
    description: 'Show pirotécnico interactivo en Canvas donde cada palabra del chat dispara fuegos artificiales sincronizados.',
    keywords: ['cohete', 'estrella', 'corazon', 'oro', 'boom']
  },
  {
    id: 'game-25',
    number: 25,
    title: 'Mega Grinch Boss',
    subtitle: 'Gran Final',
    icon: '👾',
    category: 'Acción Chat',
    accent: 'gold',
    implemented: false,
    chatMode: 'Raid cooperativa del chat contra el jefe final',
    chatHint: 'Coordina la raid escribiendo atacar, curar, escudo o ultimate para derrotar al Mega Grinch.',
    description: 'Batalla final épica de 3 fases en Canvas donde todo el chat de #imarixu une palabras para salvar la Navidad.',
    keywords: ['atacar', 'curar', 'escudo', 'ultimate']
  }
];

class MinigameRegistry {
  constructor(catalog) {
    this.catalog = catalog.map((item) => ({ ...item }));
    this.classes = new Map();
  }

  /**
   * Registers an implemented BaseMinigame subclass for a catalog ID (e.g. 'game-06').
   */
  register(gameId, GameClass, overrides = {}) {
    this.classes.set(gameId, GameClass);
    const entry = this.getById(gameId);
    if (entry) {
      entry.implemented = true;
      Object.assign(entry, overrides);
    }
    return entry;
  }

  getAll() {
    return this.catalog;
  }

  getById(gameId) {
    return this.catalog.find((g) => g.id === gameId) || null;
  }

  getByNumber(num) {
    return this.catalog.find((g) => g.number === Number(num)) || null;
  }

  getGameClass(gameId) {
    return this.classes.get(gameId) || null;
  }

  getCategories() {
    const cats = new Set(['Todos']);
    this.catalog.forEach((g) => cats.add(g.category));
    return Array.from(cats);
  }

  getImplementedCount() {
    return this.catalog.filter((g) => g.implemented).length;
  }
}

export const gameRegistry = new MinigameRegistry(GAME_CATALOG);

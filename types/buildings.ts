
import { ResourceType } from './resources';

export enum BuildingPlacement {
  OWNED = 'OWNED', // Must be on player territory
  ENEMY = 'ENEMY', // Must be on enemy territory (Parasitic)
  ANY = 'ANY'
}

export interface BuildingDef {
  id: string; 
  name: string; 
  chain: string; 
  inputs: Partial<Record<ResourceType, number>>; 
  outputs: Partial<Record<ResourceType, number>>; 
  outputsUnits?: Partial<Record<string, number>>; 
  storage?: Partial<Record<ResourceType, number>>; // New Storage Capability
  description: string;
  baseCost: Partial<Record<ResourceType, number>>; 
  costScaling: number; 
  productionScaling: number; 
  maxSlavesBase: number; 
  requires?: string[]; 
  requiredTech?: string;
  placement?: BuildingPlacement; // Default OWNED
  unique?: boolean; // Max 1 per player
  // Visuals
  image: string; // URL to the building art (Transparent PNG recommended)
  flavor?: string; // Lore text
}

/** 0 = small (< 500 m2 of floors), 1 = large (500-3000 m2), 2 = huge (>= 3000 m2). Baked into the map tiles by tools/riga-3d. */
export type SizeBand = 0 | 1 | 2;

/** The real building a lair has taken over (Riga 3D map). Its id is the map tiles' feature id. */
export interface RealSite {
  id: number;
  lat: number; // roughly the centre of the footprint, where the roof badge stands
  lng: number;
  h: number;   // height in metres
  band: SizeBand;
}

export interface ActiveBuilding {
  uid: string;
  defId: string;
  customName: string;
  lat: number;
  lng: number;
  site?: RealSite; // absent outside the Riga 3D data, or until an older lair latches onto the building at its point
  level: number;
  slaves: number;
  efficiency: number;
  unitProgress?: Record<string, number>;
  paused?: boolean;
}

const buildingImage = (id: string) => `${import.meta.env.BASE_URL}assets/buildings/${id}.webp`;

export const BUILDING_DEFINITIONS: Record<string, BuildingDef> = {
  // --- CITADEL START ---
  dark_citadel: {
    id: 'dark_citadel',
    name: 'Black Citadel',
    chain: 'Citadel',
    inputs: {},
    outputs: { [ResourceType.BLOOD]: 20.0, [ResourceType.INFLUENCE]: 10.0 },
    storage: { [ResourceType.BLOOD]: 5000, [ResourceType.GOLD]: 5000, [ResourceType.INFLUENCE]: 1000 }, 
    description: "The seat of your power. Expand your borders to claim more territory.",
    flavor: "A monolith of obsidian and bone, casting a long shadow over the map.",
    baseCost: { [ResourceType.BLOOD]: 5000, [ResourceType.OBSIDIAN]: 1000 }, 
    costScaling: 1.6, 
    productionScaling: 1.2,
    maxSlavesBase: 2000, 
    unique: true,
    image: buildingImage('dark_citadel')
  },

  // --- STORAGE CHAIN (TIER 1) ---
  blood_silo: {
    id: 'blood_silo',
    name: 'Blood Silo',
    chain: 'Storage',
    inputs: {},
    outputs: {},
    storage: { [ResourceType.BLOOD]: 5000 },
    description: "Increases Blood capacity by 5000.",
    flavor: "Iron tanks filled with the lifeblood of the innocent.",
    baseCost: { [ResourceType.BONE]: 200, [ResourceType.IRON]: 50 },
    costScaling: 1.4,
    productionScaling: 1.0,
    maxSlavesBase: 0,
    requiredTech: 'industrial_hematology',
    image: buildingImage('blood_silo')
  },
  ossuary: {
    id: 'ossuary',
    name: 'Ossuary',
    chain: 'Storage',
    inputs: {},
    outputs: {},
    storage: { [ResourceType.BONE]: 2000 },
    description: "Increases Bone capacity by 2000.",
    flavor: "Ideally sorted by rib, skull, and femur.",
    baseCost: { [ResourceType.BONE]: 500 },
    costScaling: 1.4,
    productionScaling: 1.0,
    maxSlavesBase: 0,
    requiredTech: 'basic_logistics',
    image: buildingImage('ossuary')
  },
  soul_cairn: {
    id: 'soul_cairn',
    name: 'Soul Cairn',
    chain: 'Storage',
    inputs: {},
    outputs: {},
    storage: { [ResourceType.SOULS]: 1000 },
    description: "Increases Soul capacity by 1000.",
    flavor: "The stones hum with trapped whispers.",
    baseCost: { [ResourceType.OBSIDIAN]: 200, [ResourceType.BLOOD]: 500 },
    costScaling: 1.4,
    productionScaling: 1.0,
    maxSlavesBase: 0,
    requiredTech: 'blood_sorcery',
    image: buildingImage('soul_cairn')
  },
  treasury: {
    id: 'treasury',
    name: 'Treasury',
    chain: 'Storage',
    inputs: {},
    outputs: {},
    storage: { [ResourceType.GOLD]: 5000 },
    description: "Increases Gold capacity by 5000.",
    flavor: "Greed is eternal.",
    baseCost: { [ResourceType.BONE]: 1000, [ResourceType.IRON]: 200 },
    costScaling: 1.4,
    productionScaling: 1.0,
    maxSlavesBase: 0,
    requiredTech: 'coin_of_judas',
    image: buildingImage('treasury')
  },
  warehouse: {
    id: 'warehouse',
    name: 'Warehouse',
    chain: 'Storage',
    inputs: {},
    outputs: {},
    storage: { [ResourceType.IRON]: 1000, [ResourceType.OBSIDIAN]: 1000 },
    description: "Increases Iron and Obsidian capacity.",
    flavor: "Stockpiles for the war machine.",
    baseCost: { [ResourceType.BONE]: 500, [ResourceType.INFLUENCE]: 100 },
    costScaling: 1.4,
    productionScaling: 1.0,
    maxSlavesBase: 0,
    requiredTech: 'basic_logistics',
    image: buildingImage('warehouse')
  },
  armory_storage: { // Renamed from armory to avoid conflict if any, though necrotic_armory exists
    id: 'armory_storage',
    name: 'Armory Vault',
    chain: 'Storage',
    inputs: {},
    outputs: {},
    storage: { [ResourceType.DARK_WEAPONS]: 100, [ResourceType.DARK_ARMOR]: 100 },
    description: "Stores equipment.",
    flavor: "Racks of jagged steel.",
    baseCost: { [ResourceType.IRON]: 500, [ResourceType.BONE]: 1000 },
    costScaling: 1.4,
    productionScaling: 1.0,
    maxSlavesBase: 0,
    requiredTech: 'necrotic_metallurgy',
    image: buildingImage('armory_storage')
  },

  // --- STORAGE CHAIN (TIER 2 - UPGRADES) ---
  crimson_vault: {
    id: 'crimson_vault',
    name: 'Crimson Vault',
    chain: 'Storage',
    inputs: {},
    outputs: {},
    storage: { [ResourceType.BLOOD]: 50000 },
    description: "Massive Blood storage.",
    flavor: "An ocean of red behind blast doors.",
    baseCost: { [ResourceType.IRON]: 2000, [ResourceType.OBSIDIAN]: 2000 },
    costScaling: 1.5,
    productionScaling: 1.0,
    maxSlavesBase: 0,
    requiredTech: 'deep_storage',
    requires: ['blood_silo'],
    image: buildingImage('crimson_vault')
  },
  spirit_tower: {
    id: 'spirit_tower',
    name: 'Spirit Tower',
    chain: 'Storage',
    inputs: {},
    outputs: {},
    storage: { [ResourceType.SOULS]: 10000, [ResourceType.ESSENCE]: 1000 },
    description: "Stores Souls and Essence.",
    flavor: "A beacon of spectral light.",
    baseCost: { [ResourceType.OBSIDIAN]: 5000, [ResourceType.CONCENTRATED_ESSENCE]: 50 },
    costScaling: 1.5,
    productionScaling: 1.0,
    maxSlavesBase: 0,
    requiredTech: 'deep_storage',
    requires: ['soul_cairn'],
    image: buildingImage('spirit_tower')
  },
  fortified_depot: {
    id: 'fortified_depot',
    name: 'Fortified Depot',
    chain: 'Storage',
    inputs: {},
    outputs: {},
    storage: { [ResourceType.IRON]: 10000, [ResourceType.OBSIDIAN]: 10000, [ResourceType.BONE]: 20000 },
    description: "Massive material storage.",
    flavor: "Indestructible walls guard the resources.",
    baseCost: { [ResourceType.IRON]: 5000, [ResourceType.BONE]: 10000 },
    costScaling: 1.5,
    productionScaling: 1.0,
    maxSlavesBase: 0,
    requiredTech: 'deep_storage',
    requires: ['warehouse'],
    image: buildingImage('fortified_depot')
  },
  dimensional_pocket: {
    id: 'dimensional_pocket',
    name: 'Dimensional Pocket',
    chain: 'Storage',
    inputs: {},
    outputs: {},
    storage: { 
        [ResourceType.VOID_CRYSTALS]: 500, 
        [ResourceType.REFINED_OBSIDIAN]: 2000, 
        [ResourceType.CONCENTRATED_ESSENCE]: 2000 
    },
    description: "Stores rare and volatile materials.",
    flavor: "A fold in space where things act... differently.",
    baseCost: { [ResourceType.VOID_CRYSTALS]: 50, [ResourceType.OBSIDIAN]: 10000 },
    costScaling: 2.0,
    productionScaling: 1.0,
    maxSlavesBase: 0,
    requiredTech: 'void_manipulation',
    image: buildingImage('dimensional_pocket')
  },

  // --- SURVIVAL CHAIN (TIER 1) ---
  blood_font: {
    id: 'blood_font',
    name: 'Blood Font',
    chain: 'Survival',
    inputs: {},
    outputs: { [ResourceType.BLOOD]: 20.0 },
    storage: { [ResourceType.BLOOD]: 500 },
    description: "Generates passive Blood. Staff with Slaves for +1% efficiency each.",
    flavor: "The earth bleeds for those who know where to cut.",
    baseCost: { [ResourceType.INFLUENCE]: 500 }, 
    costScaling: 1.3,
    productionScaling: 1.0,
    maxSlavesBase: 500, 
    image: buildingImage('blood_font')
  },
  human_pen: {
    id: 'human_pen',
    name: 'Human Pen',
    chain: 'Survival',
    inputs: { [ResourceType.BLOOD]: 10.0 },
    outputs: { [ResourceType.SLAVES]: 1.0 }, 
    storage: { [ResourceType.SLAVES]: 500 }, // Added Slave Storage
    description: "Captives are broken into obedient Slaves. Provides population cap.",
    flavor: "Break their will, bind their bodies.",
    baseCost: { [ResourceType.BLOOD]: 1000, [ResourceType.INFLUENCE]: 200 }, 
    costScaling: 1.4,
    productionScaling: 1.0,
    maxSlavesBase: 500, 
    requires: ['blood_font'],
    image: buildingImage('human_pen')
  },
  feeding_pit: {
    id: 'feeding_pit',
    name: 'Feeding Pit',
    chain: 'Survival',
    inputs: { [ResourceType.BLOOD]: 20.0 },
    outputs: { [ResourceType.SOULS]: 10.0 },
    storage: { [ResourceType.SOULS]: 200 },
    description: "Extract souls from the living.",
    flavor: "A gentle drain or a violent tear. The soul flows either way.",
    baseCost: { [ResourceType.BLOOD]: 2500 }, 
    costScaling: 1.3, 
    productionScaling: 1.0,
    maxSlavesBase: 500,
    requires: ['human_pen'],
    image: buildingImage('feeding_pit')
  },
  slave_quarters: {
    id: 'slave_quarters',
    name: 'Slave Quarters',
    chain: 'Survival',
    inputs: { [ResourceType.BLOOD]: 50.0 }, 
    outputs: { [ResourceType.SLAVES]: 5.0 }, 
    storage: { [ResourceType.SLAVES]: 2000 }, // Added Slave Storage
    description: "Advanced containment. High population cap.",
    flavor: "Straw mats and iron bars. Keep the livestock fresh.",
    baseCost: { [ResourceType.BONE]: 1000, [ResourceType.OBSIDIAN]: 200 }, 
    costScaling: 1.3,
    productionScaling: 1.0,
    maxSlavesBase: 2000, 
    requiredTech: 'dark_architecture',
    requires: ['human_pen'],
    image: buildingImage('slave_quarters')
  },

  // --- SURVIVAL CHAIN (TIER 2 - UPGRADES) ---
  crimson_reservoir: {
    id: 'crimson_reservoir',
    name: 'Crimson Reservoir',
    chain: 'Survival',
    inputs: { [ResourceType.SLAVES]: 5.0 }, 
    outputs: { [ResourceType.BLOOD]: 200.0 }, 
    storage: { [ResourceType.BLOOD]: 10000 },
    description: "Massive blood processing. Drains slaves dry.",
    flavor: "A lake of vitality, rippling with dark promise.",
    baseCost: { [ResourceType.BLOOD]: 20000, [ResourceType.IRON]: 5000 },
    costScaling: 1.5,
    productionScaling: 1.0,
    maxSlavesBase: 1500,
    requiredTech: 'crimson_engineering',
    requires: ['blood_font'],
    image: buildingImage('crimson_reservoir')
  },
  soul_conduit: {
    id: 'soul_conduit',
    name: 'Soul Conduit',
    chain: 'Survival',
    inputs: { [ResourceType.SLAVES]: 5.0 }, 
    outputs: { [ResourceType.SOULS]: 100.0 },
    storage: { [ResourceType.SOULS]: 5000 },
    description: "High-volume soul extraction from slave stock.",
    flavor: "The screams are filtered out. Only the energy remains.",
    baseCost: { [ResourceType.OBSIDIAN]: 10000, [ResourceType.ESSENCE]: 500 },
    costScaling: 1.5,
    productionScaling: 1.0,
    maxSlavesBase: 1000,
    requiredTech: 'soul_harvesting',
    requires: ['feeding_pit'],
    image: buildingImage('soul_conduit')
  },

  // --- CONSTRUCTION CHAIN (TIER 1) ---
  graveyard: {
    id: 'graveyard',
    name: 'Graveyard',
    chain: 'Construction',
    inputs: {},
    outputs: { [ResourceType.BONE]: 15.0 },
    storage: { [ResourceType.BONE]: 500 },
    description: "Dig for raw materials.",
    flavor: "Ancestors provide the mortar for our future.",
    baseCost: { [ResourceType.INFLUENCE]: 600 },
    costScaling: 1.3,
    productionScaling: 1.0,
    maxSlavesBase: 500,
    image: buildingImage('graveyard')
  },
  quarry: {
    id: 'quarry',
    name: 'Obsidian Quarry',
    chain: 'Construction',
    inputs: {},
    outputs: { [ResourceType.OBSIDIAN]: 10.0 },
    storage: { [ResourceType.OBSIDIAN]: 500 },
    description: "Mining volcanic glass.",
    flavor: "Sharp as a razor, black as the night.",
    baseCost: { [ResourceType.BONE]: 1500 }, 
    costScaling: 1.3,
    productionScaling: 1.0,
    maxSlavesBase: 500,
    image: buildingImage('quarry')
  },
  bone_carver: {
    id: 'bone_carver',
    name: 'Bone Carver',
    chain: 'Construction',
    inputs: { [ResourceType.BLOOD]: 10.0 },
    outputs: { [ResourceType.BONE]: 40.0 },
    description: "Artisanal bone shaping for advanced construction.",
    flavor: "Scrimshaw written in forbidden tongues.",
    baseCost: { [ResourceType.BONE]: 4000, [ResourceType.SOULS]: 100 }, 
    costScaling: 1.3,
    productionScaling: 1.1,
    maxSlavesBase: 400,
    requiredTech: 'skeletal_mastery',
    image: buildingImage('bone_carver')
  },

  // --- CONSTRUCTION CHAIN (TIER 2) ---
  catacomb_complex: {
    id: 'catacomb_complex',
    name: 'Catacomb Complex',
    chain: 'Construction',
    inputs: { [ResourceType.SLAVES]: 1.0 },
    outputs: { [ResourceType.BONE]: 100.0, [ResourceType.OBSIDIAN]: 40.0 },
    storage: { [ResourceType.BONE]: 5000, [ResourceType.OBSIDIAN]: 2000 },
    description: "Deep earth excavation network.",
    flavor: "Miles of tunnels, paved with the dead.",
    baseCost: { [ResourceType.BONE]: 50000, [ResourceType.DARK_WEAPONS]: 500 },
    costScaling: 1.5,
    productionScaling: 1.0,
    maxSlavesBase: 3000,
    requiredTech: 'deep_excavation',
    requires: ['graveyard', 'quarry'],
    image: buildingImage('catacomb_complex')
  },

  // --- METAL & WAR CHAIN ---
  blood_forge: {
    id: 'blood_forge',
    name: 'Blood Forge',
    chain: 'Metal',
    inputs: { [ResourceType.BLOOD]: 20.0 },
    outputs: { [ResourceType.IRON]: 5.0 },
    storage: { [ResourceType.IRON]: 200 },
    description: "Smelts iron using blood.",
    flavor: "Quenched in gore, the steel never rusts.",
    baseCost: { [ResourceType.BONE]: 4000, [ResourceType.OBSIDIAN]: 1000 }, 
    costScaling: 1.4,
    productionScaling: 1.0,
    maxSlavesBase: 500,
    requires: ['quarry'],
    image: buildingImage('blood_forge')
  },
  obsidian_smelter: {
    id: 'obsidian_smelter',
    name: 'Obsidian Smelter',
    chain: 'Metal',
    inputs: { [ResourceType.OBSIDIAN]: 40.0 }, 
    outputs: { [ResourceType.REFINED_OBSIDIAN]: 10.0 }, 
    storage: { [ResourceType.REFINED_OBSIDIAN]: 100 },
    description: "Refines raw obsidian. Vital for elite equipment.",
    baseCost: { [ResourceType.IRON]: 1500, [ResourceType.BONE]: 5000 }, 
    costScaling: 1.4,
    productionScaling: 1.0,
    maxSlavesBase: 500,
    requires: ['blood_forge'],
    image: buildingImage('obsidian_smelter')
  },
  necrotic_armory: {
    id: 'necrotic_armory',
    name: 'Necrotic Armory',
    chain: 'Metal',
    inputs: { [ResourceType.IRON]: 10.0, [ResourceType.REFINED_OBSIDIAN]: 10.0, [ResourceType.BLOOD]: 50.0 },
    outputs: { [ResourceType.DARK_WEAPONS]: 1.0, [ResourceType.DARK_ARMOR]: 1.0 },
    description: "Forges dark weapons and armor.",
    flavor: "Blades that hunger and plates that bleed.",
    baseCost: { [ResourceType.REFINED_OBSIDIAN]: 500, [ResourceType.IRON]: 2500 }, 
    costScaling: 1.5,
    productionScaling: 1.0,
    maxSlavesBase: 400,
    requires: ['obsidian_smelter'],
    requiredTech: 'necrotic_metallurgy',
    image: buildingImage('necrotic_armory')
  },

  // --- CITADEL & HEROES ---
  vampire_manor: {
    id: 'vampire_manor',
    name: 'Vampire Manor',
    chain: 'Citadel',
    inputs: { [ResourceType.BLOOD]: 50.0, [ResourceType.SLAVES]: 2.0 },
    outputs: { [ResourceType.INFLUENCE]: 5.0 },
    storage: { [ResourceType.INFLUENCE]: 5000 },
    description: "Grants +1 Hero Slot. Maintains minor lords.",
    flavor: "Decadence and decay in equal measure.",
    baseCost: { [ResourceType.INFLUENCE]: 10000, [ResourceType.REFINED_OBSIDIAN]: 1000 }, 
    costScaling: 2.0,
    productionScaling: 1.0,
    maxSlavesBase: 1000, 
    requiredTech: 'noble_lineage',
    image: buildingImage('vampire_manor')
  },
  throne_of_night: {
    id: 'throne_of_night',
    name: 'Throne of Night',
    chain: 'Citadel',
    inputs: { [ResourceType.BLOOD]: 500.0, [ResourceType.SOULS]: 100.0 },
    outputs: { [ResourceType.INFLUENCE]: 50.0 },
    storage: { [ResourceType.INFLUENCE]: 50000, [ResourceType.BLOOD]: 50000 },
    description: "Grants +2 Hero Slots. The seat of supreme power. Unique.",
    flavor: "A chair of bone, from which the world looks small.",
    baseCost: { [ResourceType.INFLUENCE]: 250000, [ResourceType.VOID_CRYSTALS]: 250 }, 
    costScaling: 3.0,
    productionScaling: 1.0,
    maxSlavesBase: 5000, 
    unique: true,
    requiredTech: 'dark_sovereignty',
    requires: ['vampire_manor'],
    image: buildingImage('throne_of_night')
  },

  // --- MILITARY INFRASTRUCTURE ---
  spire_of_wailing: {
    id: 'spire_of_wailing',
    name: 'Spire of Wailing',
    chain: 'Military',
    inputs: { [ResourceType.ESSENCE]: 0.5 }, 
    outputs: { [ResourceType.SOULS]: 10.0 },
    storage: { [ResourceType.SOULS]: 1000 },
    description: "Attracts spirits. Required for Spectres.",
    flavor: "The wind through the spires sounds like the damned.",
    baseCost: { [ResourceType.OBSIDIAN]: 8000, [ResourceType.ESSENCE]: 500 },
    costScaling: 1.4,
    productionScaling: 1.0,
    maxSlavesBase: 200,
    requiredTech: 'ethereal_binding',
    image: buildingImage('spire_of_wailing')
  },
  dueling_grounds: {
    id: 'dueling_grounds',
    name: 'Dueling Grounds',
    chain: 'Military',
    inputs: { [ResourceType.BLOOD]: 50.0 },
    outputs: {},
    description: "Arena for Vampire training. Required for Blood Knights.",
    flavor: "Only the strongest survive the training. The rest are dinner.",
    baseCost: { [ResourceType.DARK_WEAPONS]: 500, [ResourceType.BONE]: 10000 },
    costScaling: 1.4,
    productionScaling: 1.0,
    maxSlavesBase: 500,
    requiredTech: 'sanguine_aristocracy',
    image: buildingImage('dueling_grounds')
  },
  bone_bowyer: {
    id: 'bone_bowyer',
    name: 'Bone Bowyer',
    chain: 'Military',
    inputs: { [ResourceType.BONE]: 80.0 }, 
    outputs: {},
    outputsUnits: { 'skeleton_archer': 1.0 }, 
    description: "Crafts bows from bone and sinew. Raises Skeleton Archers.",
    flavor: "The snap of bone, the whistle of death.",
    baseCost: { [ResourceType.BONE]: 4000, [ResourceType.INFLUENCE]: 500 },
    costScaling: 1.4,
    productionScaling: 1.0,
    maxSlavesBase: 400,
    requiredTech: 'skeletal_archery',
    image: buildingImage('bone_bowyer')
  },
  sanguine_fletcher: {
    id: 'sanguine_fletcher',
    name: 'Sanguine Fletcher',
    chain: 'Military',
    inputs: { [ResourceType.BLOOD]: 100.0, [ResourceType.DARK_WEAPONS]: 2.0 },
    outputs: {},
    outputsUnits: { 'vampire_marksman': 0.5 },
    description: "Trains Vampire Marksmen.",
    flavor: "Every arrow seeks the heart.",
    baseCost: { [ResourceType.OBSIDIAN]: 8000, [ResourceType.BLOOD]: 15000 },
    costScaling: 1.5,
    productionScaling: 1.0,
    maxSlavesBase: 300,
    requiredTech: 'blood_ballistics',
    requires: ['dueling_grounds'],
    image: buildingImage('sanguine_fletcher')
  },
  cursed_library: {
    id: 'cursed_library',
    name: 'Cursed Library',
    chain: 'Military',
    inputs: { [ResourceType.SOULS]: 20.0 },
    outputs: { [ResourceType.CONCENTRATED_ESSENCE]: 1.0 },
    storage: { [ResourceType.CONCENTRATED_ESSENCE]: 500 },
    description: "Forbidden knowledge storage. Required for Liches.",
    flavor: "Books bound in skin, inked in blood.",
    baseCost: { [ResourceType.OBSIDIAN]: 12000, [ResourceType.ESSENCE]: 2500 },
    costScaling: 1.5,
    productionScaling: 1.0,
    maxSlavesBase: 300,
    requiredTech: 'phylactery_crafting',
    image: buildingImage('cursed_library')
  },
  hall_of_lords: { 
    id: 'hall_of_lords',
    name: 'Hall of Lords',
    chain: 'Military',
    inputs: { [ResourceType.INFLUENCE]: 50.0 },
    outputs: {},
    description: "Seat of power for Minor Lords. (+1 Hero Slot)",
    baseCost: { [ResourceType.REFINED_OBSIDIAN]: 1500, [ResourceType.VOID_CRYSTALS]: 100 },
    costScaling: 2.0,
    productionScaling: 1.0,
    maxSlavesBase: 500,
    requiredTech: 'dark_court',
    image: buildingImage('hall_of_lords')
  },

  // --- MAGIC CHAIN ---
  blood_altar: {
    id: 'blood_altar',
    name: 'Blood Altar',
    chain: 'Magic',
    inputs: { [ResourceType.BLOOD]: 50.0, [ResourceType.SOULS]: 10.0 }, 
    outputs: { [ResourceType.ESSENCE]: 2.0 }, 
    // +500, was +100: Alchemy Wing costs 1,000 Essence, Necromancy Sanctum 1,500, Cursed Library 2,500, and every Altar after the
    // first costs 1.5x more bone, so with +100 each the Essence store could never reach those prices and the whole
    // Concentrated Essence chain (Wing, Library, liches, Void) was out of reach. The Spirit Tower (+1,000) needs Concentrated Essence itself.
    storage: { [ResourceType.ESSENCE]: 500 },
    description: "Sacrifice blood and souls for Essence.",
    flavor: "The gods are dead. We take their power.",
    baseCost: { [ResourceType.BONE]: 5000, [ResourceType.IRON]: 1000 },
    costScaling: 1.5,
    productionScaling: 1.0,
    maxSlavesBase: 500, 
    requires: ['blood_forge'],
    requiredTech: 'blood_sorcery',
    image: buildingImage('blood_altar')
  },
  alchemy_wing: {
    id: 'alchemy_wing',
    name: 'Alchemy Wing',
    chain: 'Magic',
    inputs: { [ResourceType.ESSENCE]: 5.0, [ResourceType.BONE]: 50.0 }, 
    outputs: { [ResourceType.CONCENTRATED_ESSENCE]: 1.0 }, 
    description: "Distills essence.",
    flavor: "Bubbling vials of liquid nightmare.",
    baseCost: { [ResourceType.ESSENCE]: 1000, [ResourceType.OBSIDIAN]: 2500 },
    costScaling: 1.6,
    productionScaling: 1.0,
    maxSlavesBase: 400,
    requires: ['blood_altar'],
    requiredTech: 'alchemy_basics',
    image: buildingImage('alchemy_wing')
  },
  void_rift: {
    id: 'void_rift',
    name: 'Void Rift',
    chain: 'Magic',
    inputs: { [ResourceType.CONCENTRATED_ESSENCE]: 2.0, [ResourceType.SOULS]: 40.0 }, // Reduced Soul Cost
    outputs: { [ResourceType.VOID_CRYSTALS]: 0.25 }, // Increased Rate (was 0.15)
    storage: { [ResourceType.VOID_CRYSTALS]: 50 },
    description: "Yields Void Crystals.",
    flavor: "Stare not too long, lest it stares back.",
    baseCost: { [ResourceType.CONCENTRATED_ESSENCE]: 250, [ResourceType.OBSIDIAN]: 25000 },
    costScaling: 2.0,
    productionScaling: 1.0,
    maxSlavesBase: 500,
    requires: ['alchemy_wing'],
    requiredTech: 'void_manipulation',
    image: buildingImage('void_rift')
  },

  // --- ELITE TRAINING CHAIN ---
  necromancy_sanctum: {
    id: 'necromancy_sanctum',
    name: 'Necromancy Sanctum',
    chain: 'Elite',
    inputs: { [ResourceType.BONE]: 100.0, [ResourceType.SOULS]: 10.0 },
    outputs: {},
    outputsUnits: { 'skeleton_warrior': 1.0 },
    description: "Automatically raises Skeletons.",
    flavor: "The dead do not rest here. They enlist.",
    baseCost: { [ResourceType.ESSENCE]: 1500, [ResourceType.BONE]: 10000 },
    costScaling: 1.5,
    productionScaling: 1.0,
    maxSlavesBase: 300,
    requires: ['blood_altar'],
    requiredTech: 'skeletal_mastery',
    image: buildingImage('necromancy_sanctum')
  },

  // --- PARASITIC CHAIN (On Enemy Territory) ---
  whispering_totem: {
    id: 'whispering_totem',
    name: 'Whispering Totem',
    chain: 'Parasitic',
    inputs: {},
    outputs: { [ResourceType.INFLUENCE]: 5.0 }, 
    description: "Corrupts enemy lands over time. Must be built on Enemy land.",
    flavor: "A subtle monument to madness.",
    baseCost: { [ResourceType.BONE]: 2000, [ResourceType.SOULS]: 500 },
    costScaling: 1.3,
    productionScaling: 1.0,
    maxSlavesBase: 0,
    placement: BuildingPlacement.ENEMY,
    requiredTech: 'subversive_influence',
    image: buildingImage('whispering_totem')
  },
  shadow_siphon: {
    id: 'shadow_siphon',
    name: 'Shadow Siphon',
    chain: 'Parasitic',
    inputs: {},
    outputs: { [ResourceType.BLOOD]: 10.0, [ResourceType.SOULS]: 2.0 },
    description: "Steals resources from local populace.",
    flavor: "They grow weak, we grow strong.",
    baseCost: { [ResourceType.OBSIDIAN]: 4000, [ResourceType.DARK_WEAPONS]: 100 },
    costScaling: 1.3,
    productionScaling: 1.0,
    maxSlavesBase: 0,
    placement: BuildingPlacement.ENEMY,
    requiredTech: 'resource_leeching',
    image: buildingImage('shadow_siphon')
  },
  blood_tax_office: {
    id: 'blood_tax_office',
    name: 'Blood Tax Office',
    chain: 'Parasitic',
    inputs: { [ResourceType.INFLUENCE]: 10.0 },
    outputs: { [ResourceType.BLOOD]: 50.0 },
    description: "Aggressively drains blood. High relationship penalty.",
    flavor: "The bureaucracy of death.",
    baseCost: { [ResourceType.INFLUENCE]: 2500, [ResourceType.DARK_WEAPONS]: 150 },
    costScaling: 1.4,
    productionScaling: 1.0,
    maxSlavesBase: 0,
    placement: BuildingPlacement.ENEMY,
    requiredTech: 'blood_tithe_rights',
    image: buildingImage('blood_tax_office')
  },

  // --- SYMBIOTIC CHAIN (On Enemy Territory) ---
  cultist_lodge: {
    id: 'cultist_lodge',
    name: 'Cultist Lodge',
    chain: 'Symbiotic',
    inputs: { [ResourceType.INFLUENCE]: 20.0 },
    outputs: { [ResourceType.SOULS]: 20.0 }, 
    description: "Symbiotic: Spreads corruption rapidly (+Influence area effect).",
    flavor: "Open your mind to the darkness.",
    baseCost: { [ResourceType.INFLUENCE]: 10000, [ResourceType.BLOOD]: 8000 },
    costScaling: 1.5,
    productionScaling: 1.0,
    maxSlavesBase: 0,
    placement: BuildingPlacement.ENEMY,
    requiredTech: 'cult_propagation',
    image: buildingImage('cultist_lodge')
  },
  
  // --- ECONOMY / MERCENARY CHAIN ---
  shadow_market: {
    id: 'shadow_market',
    name: 'Shadow Market',
    chain: 'Construction',
    inputs: { [ResourceType.INFLUENCE]: 5.0 },
    outputs: { [ResourceType.GOLD]: 10.0 },
    description: "A hub for illicit trade and mercenaries.",
    flavor: "Everything has a price. Even loyalty.",
    baseCost: { [ResourceType.INFLUENCE]: 2500, [ResourceType.BLOOD]: 1500 },
    costScaling: 1.4,
    productionScaling: 1.0,
    maxSlavesBase: 500,
    requiredTech: 'mercenary_contracts',
    image: buildingImage('shadow_market')
  }
};

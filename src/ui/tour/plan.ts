// Schematic visitor landmarks from the six supplied floor plans, in west-to-east order.
// This model has no tenant IDs, entitlements or wayfinding coordinates.
export const plans = [
  {
    west: ['Hyper Market'],
    rear: ['Newyork Accessories', 'Baladna Ice Cream', 'Titi Optics', 'Ximi Vogue', 'Ooredoo', 'Piazza Italia'],
    east: ['Italian Furniture'],
    front: [
      'Croissant House',
      'Toys',
      'Clothes',
      'Jewelry',
      'Shehab Jewelry',
      'Nour Alhuda Jewelry',
      'Money Exchange',
      'Smokers Center',
      '21 Cafe',
      'Local Brand',
    ],
    kiosks: ['Segafredo', 'Jawwal', 'Vanilla'],
  },
  {
    west: ['Hyper Market'],
    rear: [],
    east: ['Italian Furniture'],
    front: ['Multi Brand Store', 'Nevada Cafe'],
  },
  {
    west: ['Hotel Entrance', 'Go Sports'],
    rear: ['Money Exchange', 'Clothes', 'Perspective', 'LOFT', 'Adnan Jaber', 'Iconic Multi-brand Store'],
    east: ['Skating & Bowling'],
    front: ['The National Bank', 'Espresso Lab', 'Popcorn', 'Women’s Secret', 'Inglot', 'Toys Store'],
  },
  {
    west: ['Grand Store'],
    rear: ['Oasis', 'Wrangler Lee', 'Multi Brand', 'GUESS', 'Multi Brand Store', 'Primark Clothes', 'Galleria'],
    east: ['Break Out', 'Cinema', 'Cinema 1', 'Cinema 2'],
    front: ['Mirrors', 'Zaman Cafe', 'Yoyso', 'Springfield'],
  },
  {
    west: ['Grand Store'],
    rear: [
      'Clothes Store',
      'Ziddy',
      'Flavor',
      'Natural',
      'Maslamani',
      'MultiBrand Sportwear',
      'Entrance',
      'Penti',
      'Icon Mall Management',
    ],
    east: ['New Art Coffee', 'Telefoni', 'KOTON'],
    front: [
      'Kitan',
      'Trend Store',
      'Mayoral',
      'Uncle Osaka',
      'Beauty Care',
      'Sarar',
      'Dagi',
      'DOGO',
      'Tarifi Optics',
      'Aisha',
      'Tarifi Pharmacy',
      'Natsheh 5&10',
    ],
    kiosks: ['BOP'],
  },
  {
    west: ['Jungle'],
    rear: [
      'Chinese Food',
      'Fit & Fun Parmesan',
      'G-Burger',
      'Romman Juices',
      'Sensie',
      'Snack Corner',
      'Hardeez',
      'KFC',
      'Healthy Food',
    ],
    east: ['Pizza', 'Mexican Food', 'Oskob Arabic Food', 'Chickn Waffle', 'Melt Burger', 'Asian Food'],
    front: ['Maramieh Restaurant', 'Lemon Cafe', 'Froyo', 'Papparouti'],
    kiosks: ['Bake n Roll', 'Nutella Food Bazzar', 'Panorama Elevator'],
  },
];
export const places = plans.map((p) => [...p.west, ...p.rear, ...p.east, ...p.front, ...(p.kiosks ?? [])]);
export type View = {
  exploded?: boolean;
  matches?: string[];
  inside: boolean;
  exterior?: boolean;
  level: number;
  place: string;
};

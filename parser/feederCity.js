// Which of the 11 feeder cities on the Cities screen a warehouse or a "Supply City" belongs to (pure).
//
// The stock report names warehouses ("Noida N1 - Feeder"), the sales report names the city an order was sent from
// ("Supply City", for example UP-NCR or Vadodara). Both are filed under one feeder city, so units sold and stock can
// be compared. Names that fit nowhere return null; the screen lists them instead of guessing.
const FEEDERS = ['Rajpura', 'Delhi NCR', 'Jaipur', 'Lucknow', 'Ahmedabad', 'Mumbai', 'Kolkata', 'Pune', 'Nagpur', 'Hyderabad', 'Bengaluru'];

// The start of a warehouse name -> feeder city.
const WAREHOUSES = [
  ['farukh', 'Delhi NCR'], ['faridabad', 'Delhi NCR'], ['kundli', 'Delhi NCR'], ['noida', 'Delhi NCR'], ['greater noida', 'Delhi NCR'],
  ['gurgaon', 'Delhi NCR'], ['gurugram', 'Delhi NCR'], ['ghaziabad', 'Delhi NCR'], ['delhi', 'Delhi NCR'],
  ['mumbai', 'Mumbai'], ['bhiwandi', 'Mumbai'], ['pune', 'Pune'], ['nagpur', 'Nagpur'],
  ['beng', 'Bengaluru'], ['bang', 'Bengaluru'], ['chennai', 'Bengaluru'], ['hyder', 'Hyderabad'],
  ['kolkata', 'Kolkata'], ['patna', 'Kolkata'], ['ahmed', 'Ahmedabad'], ['lucknow', 'Lucknow'], ['jaipur', 'Jaipur'], ['rajpura', 'Rajpura'],
];

// Cities that are served from another feeder than the rest of their state.
const CITY_FIRST = {
  panchkula: 'Rajpura', dehradun: 'Rajpura', tirupati: 'Bengaluru', belgaum: 'Pune',
  mumbai: 'Mumbai', nashik: 'Mumbai', thane: 'Mumbai', 'navi mumbai': 'Mumbai',
  nagpur: 'Nagpur', amravati: 'Nagpur', akola: 'Nagpur', chandrapur: 'Nagpur', wardha: 'Nagpur',
  'up-ncr': 'Delhi NCR', 'hr-ncr': 'Delhi NCR', ghaziabad: 'Delhi NCR', noida: 'Delhi NCR', 'greater noida': 'Delhi NCR', meerut: 'Delhi NCR',
  agra: 'Delhi NCR', aligarh: 'Delhi NCR', mathura: 'Delhi NCR', bareilly: 'Delhi NCR', saharanpur: 'Delhi NCR', moradabad: 'Delhi NCR',
  muzaffarnagar: 'Delhi NCR',
};

const STATES = {
  delhi: 'Delhi NCR', haryana: 'Delhi NCR', uttarakhand: 'Delhi NCR',
  punjab: 'Rajpura', chandigarh: 'Rajpura', 'himachal pradesh': 'Rajpura', 'jammu and kashmir': 'Rajpura', 'jammu & kashmir': 'Rajpura', ladakh: 'Rajpura',
  'uttar pradesh': 'Lucknow', rajasthan: 'Jaipur', gujarat: 'Ahmedabad', maharashtra: 'Pune', goa: 'Pune',
  'madhya pradesh': 'Nagpur', chhattisgarh: 'Nagpur', karnataka: 'Bengaluru', 'tamil nadu': 'Bengaluru', kerala: 'Bengaluru', puducherry: 'Bengaluru',
  telangana: 'Hyderabad', 'andhra pradesh': 'Hyderabad',
  'west bengal': 'Kolkata', bihar: 'Kolkata', jharkhand: 'Kolkata', odisha: 'Kolkata', orissa: 'Kolkata', assam: 'Kolkata', sikkim: 'Kolkata',
  meghalaya: 'Kolkata', tripura: 'Kolkata', manipur: 'Kolkata', mizoram: 'Kolkata', nagaland: 'Kolkata', 'arunachal pradesh': 'Kolkata',
};

const low = (s) => String(s || '').trim().toLowerCase();

/** "Mumbai M10 - Feeder" -> "Mumbai"; null when the name is not known. */
function feederOfWarehouse(name) {
  const text = low(name);
  const hit = WAREHOUSES.find(([start]) => text.startsWith(start));
  return hit ? hit[1] : null;
}

/** Supply City and Supply State of a sales row -> feeder city; null when neither is known. */
function feederOfSupply(city, state) {
  const name = low(city).split(' (')[0]; // "Udaipur (Rajasthan)" -> "udaipur"
  return CITY_FIRST[name] || STATES[low(state)] || null;
}

module.exports = { FEEDERS, feederOfWarehouse, feederOfSupply };

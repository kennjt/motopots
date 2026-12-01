export const DELIVERY_REGION = {
  code: "050000000",
  name: "Region V (Bicol Region)",
  displayName: "Region V – Bicol Region",
};

export const DELIVERY_PROVINCE = {
  code: "051700000",
  name: "Camarines Sur",
};

const makeBarangays = (municipalityCode, entries) =>
  entries.map(([code, name]) => ({ code, name, municipalityCode }));

export const DELIVERY_MUNICIPALITIES = [
  {
    code: "0501734000",
    name: "Sipocot",
    barangays: makeBarangays("0501734000", [
      ["0501734001", "Aldezar"], ["0501734002", "Alteza"], ["0501734003", "Anib"],
      ["0501734004", "Awayan"], ["0501734005", "Azucena"], ["0501734006", "Bagong Sirang"],
      ["0501734007", "Binahian"], ["0501734008", "Bolo Sur"], ["0501734009", "Bolo Norte"],
      ["0501734010", "Bulan"], ["0501734011", "Bulawan"], ["0501734012", "Cabuyao"],
      ["0501734013", "Caima"], ["0501734014", "Calagbangan"], ["0501734015", "Calampinay"],
      ["0501734016", "Carayrayan"], ["0501734017", "Cotmo"], ["0501734018", "Gabi"],
      ["0501734019", "Gaongan"], ["0501734020", "Impig"], ["0501734021", "Lipilip"],
      ["0501734022", "Lubigan Jr."], ["0501734023", "Lubigan Sr."], ["0501734024", "Malaguico"],
      ["0501734025", "Malubago"], ["0501734026", "Manangle"], ["0501734027", "Mangga"],
      ["0501734028", "Mangapo"], ["0501734029", "Manlubang"], ["0501734030", "Mantila"],
      ["0501734031", "North Centro"], ["0501734032", "North Villazar"], ["0501734034", "Sagrada Familia"],
      ["0501734035", "Salanda"], ["0501734036", "Salvacion"], ["0501734037", "San Isidro"],
      ["0501734038", "San Vicente"], ["0501734039", "Serranzana"], ["0501734040", "South Centro"],
      ["0501734041", "South Villazar"], ["0501734042", "Taisan"], ["0501734043", "Tara"],
      ["0501734044", "Tible"], ["0501734045", "Tula-tula"], ["0501734046", "Vigaan"],
      ["0501734048", "Yabo"],
    ]),
  },
  {
    code: "0501719000",
    name: "Lupi",
    barangays: makeBarangays("0501719000", [
      ["0501719001", "Alleomar"], ["0501719003", "Bagangan Sr."], ["0501719004", "Bagong Sikat"],
      ["0501719005", "Bel-Cruz"], ["0501719006", "Bangon"], ["0501719007", "Barrera Jr."],
      ["0501719008", "Barrera Sr."], ["0501719009", "Belwang"], ["0501719010", "Buenasuerte"],
      ["0501719011", "Bulawan Jr."], ["0501719012", "Bulawan Sr."], ["0501719013", "Cabutagan"],
      ["0501719014", "Kaibigan"], ["0501719015", "Casay"], ["0501719016", "Colacling"],
      ["0501719017", "Cristo Rey"], ["0501719018", "Del Carmen"], ["0501719019", "Haguimit"],
      ["0501719020", "Haluban"], ["0501719021", "La Purisima"], ["0501719022", "Lourdes"],
      ["0501719024", "Mangcawayan"], ["0501719025", "Napolidan"], ["0501719027", "Poblacion"],
      ["0501719028", "Polantuna"], ["0501719029", "Sagrada"], ["0501719030", "Salvacion"],
      ["0501719031", "San Isidro"], ["0501719032", "San Jose"], ["0501719033", "San Pedro"],
      ["0501719035", "San Rafael Norte"], ["0501719036", "San Rafael Sur"], ["0501719037", "San Ramon"],
      ["0501719038", "San Vicente"], ["0501719039", "Sooc"], ["0501719040", "Tanawan"],
      ["0501719041", "Tible"], ["0501719042", "Tapi"],
    ]),
  },
  {
    code: "0501718000",
    name: "Libmanan",
    barangays: makeBarangays("0501718000", [
      ["0501718001", "Aslong"], ["0501718002", "Awayan"], ["0501718003", "Bagacay"],
      ["0501718004", "Bagadion"], ["0501718005", "Bagamelon"], ["0501718006", "Bagumbayan"],
      ["0501718007", "Bahao"], ["0501718008", "Bahay"], ["0501718009", "Beguito Nuevo"],
      ["0501718010", "Beguito Viejo"], ["0501718012", "Begajo Norte"], ["0501718013", "Begajo Sur"],
      ["0501718014", "Bikal"], ["0501718015", "Busak"], ["0501718016", "Caima"],
      ["0501718017", "Calabnigan"], ["0501718018", "Camambugan"], ["0501718019", "Cambalidio"],
      ["0501718020", "Candami"], ["0501718021", "Candato"], ["0501718022", "Cawayan"],
      ["0501718023", "Concepcion"], ["0501718024", "Cuyapi"], ["0501718025", "Danawan"],
      ["0501718026", "Duang Niog"], ["0501718027", "Handong"], ["0501718028", "Ibid"],
      ["0501718029", "Inalahan"], ["0501718030", "Labao"], ["0501718031", "Libod I"],
      ["0501718032", "Libod II"], ["0501718033", "Loba-loba"], ["0501718035", "Mabini"],
      ["0501718036", "Malansad Nuevo"], ["0501718037", "Malansad Viejo"], ["0501718038", "Malbogon"],
      ["0501718039", "Malinao"], ["0501718040", "Mambalite"], ["0501718041", "Mambayawas"],
      ["0501718042", "Mambulo Nuevo"], ["0501718043", "Mambulo Viejo"], ["0501718044", "Mancawayan"],
      ["0501718045", "Mandacanan"], ["0501718046", "Mantalisay"], ["0501718047", "Padlos"],
      ["0501718048", "Pag-Oring Nuevo"], ["0501718049", "Pag-Oring Viejo"], ["0501718050", "Palangon"],
      ["0501718051", "Palong"], ["0501718052", "Patag"], ["0501718053", "Planza"],
      ["0501718054", "Poblacion"], ["0501718055", "Potot"], ["0501718056", "Puro-Batia"],
      ["0501718057", "Rongos"], ["0501718058", "Salvacion"], ["0501718060", "San Isidro"],
      ["0501718061", "San Juan"], ["0501718062", "San Pablo"], ["0501718063", "San Vicente"],
      ["0501718064", "Sibujo"], ["0501718065", "Sigamot"], ["0501718066", "Station-Church Site"],
      ["0501718067", "Taban-Fundado"], ["0501718068", "Tampuhan"], ["0501718069", "Tanag"],
      ["0501718070", "Tarum"], ["0501718071", "Tinalmud Nuevo"], ["0501718072", "Tinalmud Viejo"],
      ["0501718073", "Tinangkihan"], ["0501718074", "Udoc"], ["0501718075", "Umalo"],
      ["0501718076", "Uson"], ["0501718077", "Villasocorro"], ["0501718078", "Villadima"],
    ]),
  },
];

export function getMunicipality(code) {
  return DELIVERY_MUNICIPALITIES.find((municipality) => municipality.code === code) || null;
}

export function getBarangay(municipalityCode, barangayCode) {
  return getMunicipality(municipalityCode)?.barangays.find(
    (barangay) => barangay.code === barangayCode,
  ) || null;
}

export function isSupportedDeliveryAddress(address) {
  const municipality = getMunicipality(address?.cityCode);
  const barangay = getBarangay(address?.cityCode, address?.barangayCode);
  const regionName = String(address?.region || "").trim().toLowerCase();
  const provinceName = String(address?.province || "").trim().toLowerCase();
  return Boolean(
    address?.isPsgcVerified === true &&
    municipality &&
      barangay &&
      address?.regionCode === DELIVERY_REGION.code &&
      (regionName === DELIVERY_REGION.name.toLowerCase() || regionName === DELIVERY_REGION.displayName.toLowerCase()) &&
      address?.provinceCode === DELIVERY_PROVINCE.code &&
      provinceName === DELIVERY_PROVINCE.name.toLowerCase() &&
      address?.city === municipality.name &&
      address?.barangay === barangay.name &&
      String(address?.houseNumber || "").trim() &&
      String(address?.street || "").trim() &&
      String(address?.label || "").trim(),
  );
}

export function findLocationByNames(address) {
  const municipality = DELIVERY_MUNICIPALITIES.find(
    (item) => item.name.toLowerCase() === String(address?.city || "").trim().toLowerCase(),
  );
  const barangay = municipality?.barangays.find(
    (item) => item.name.toLowerCase() === String(address?.barangay || "").trim().toLowerCase(),
  );
  return municipality && barangay ? { municipality, barangay } : null;
}

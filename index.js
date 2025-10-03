const { onRequest } = require('firebase-functions/v2/https');
const { defineSecret } = require('firebase-functions/params');
const swisseph = require('swisseph');
const { Client } = require('@googlemaps/google-maps-services-js');
const path = require('path');
const functions = require('firebase-functions');

// Define el secreto para Google Maps API Key
const googleMapsApiKey = defineSecret('GOOGLE_MAPS_API_KEY');

// Inicializa el cliente de Google Maps
const gmapsClient = new Client({});

// Configura el path de efemérides local (cacheado en deployment)
const ephePath = path.join(__dirname, 'ephe');
swisseph.swe_set_ephe_path(ephePath);

// Función principal: generateNatalChart como HTTP onRequest (Gen2)
exports.generateNatalChart = onRequest({
  memory: '512MB',
  secrets: [googleMapsApiKey],
}, async (req, res) => {
  if (req.method !== 'POST') {
    return res.status(405).send({ error: 'Method Not Allowed' });
  }

  // 1. Validar y extraer datos de req.body (alineado con OpenAPI schema)
  const { year, month, day, hour, minute, placeId } = req.body;
  if (!year || !month || !day || hour == null || minute == null || !placeId) {
    return res.status(400).send({
      error: {
        code: 400,
        message: 'Faltan datos de nacimiento o el ID del lugar.',
      },
    });
  }

  // 2. Obtener datos geográficos desde Google Maps
  let geoData;
  try {
    const birthDatetime = new Date(year, month - 1, day, hour, minute);
    const apiKey = googleMapsApiKey.value();

    const placeDetails = await gmapsClient.placeDetails({
      params: {
        place_id: placeId,
        key: apiKey,
        fields: ['geometry'],
      },
    });
    const location = placeDetails.data.result.geometry.location;

    const timezoneResult = await gmapsClient.timezone({
      params: {
        location: location,
        timestamp: Math.floor(birthDatetime.getTime() / 1000),
        key: apiKey,
      },
    });
    const { rawOffset, dstOffset } = timezoneResult.data;
    const totalUtcOffset = (rawOffset + dstOffset) / 3600;

    geoData = {
      lat: location.lat,
      lon: location.lng,
      timezoneUtc: totalUtcOffset,
    };
  } catch (error) {
    functions.logger.error('Error con la API de Google Maps:', error);
    return res.status(500).send({
      error: {
        code: 500,
        message: 'Error al obtener datos geográficos.',
      },
    });
  }

  // 3. Calcular la carta natal
  const { lat, lon, timezoneUtc } = geoData;
  const localHourDecimal = hour + minute / 60.0;
  const jdLocal = swisseph.swe_julday(year, month, day, localHourDecimal,
      swisseph.SE_GREG_CAL);
  const jdUtc = jdLocal - (timezoneUtc / 24.0);

  const flags = swisseph.SEFLG_SPEED;

  const celestialBodies = {
    Sol: swisseph.SE_SUN,
    Luna: swisseph.SE_MOON,
    Mercurio: swisseph.SE_MERCURY,
    Venus: swisseph.SE_VENUS,
    Marte: swisseph.SE_MARS,
    'Júpiter': swisseph.SE_JUPITER,
    Saturno: swisseph.SE_SATURN,
    Urano: swisseph.SE_URANUS,
    Neptuno: swisseph.SE_NEPTUNE,
    'Plutón': swisseph.SE_PLUTO,
    'Nodo Norte Verdadero': swisseph.SE_TRUE_NODE,
    'Nodo Norte Medio': swisseph.SE_MEAN_NODE,
  };

  const positions = {};
  for (const [name, id] of Object.entries(celestialBodies)) {
    const res = swisseph.swe_calc_ut(jdUtc, id, flags);
    if (res.error) {
      functions.logger.error(`Error calculando ${name}:`, res.error);
      continue;
    }
    positions[name] = res.longitude;
  }

  const houses = swisseph.swe_houses(jdUtc, lat, lon, 'P');
  let houseCusps = [];
  if (!houses.error) {
    houseCusps = houses.cusps.slice(1);  // Ignora el índice 0 (duplicado)
    positions.Ascendente = houses.ascendant;
    positions['Medio Cielo'] = houses.mc;
    const fortuneCalc = (positions.Ascendente + positions.Luna -
                        positions.Sol + 360) % 360;
    positions['Rueda Fortuna'] = fortuneCalc;
  } else {
    functions.logger.error('Error calculando casas:', houses.error);
    return res.status(500).send({
      error: {
        code: 500,
        message: 'Error al calcular las casas astrológicas.',
      },
    });
  }

  // 4. Procesar aspectos (función calculateAspects - asumiendo está definida)
  const orbs = { major: 8, medium: 4, minor: 2 };
  const orbLuminaryBonus = 2;
  const aspects = calculateAspects(positions, orbs, orbLuminaryBonus);

  // 5. Formatear la respuesta (basado en tu código original, truncado)
  const chartInfo = {
    fecha_local: {
      fecha_formateada: `${day}/${month}/${year}`,
      hora_formateada: `${hour}:${minute.toString().padStart(2, '0')}`,
    },
    ubicacion: {
      latitud_formateada: `${Math.abs(geoData.lat).toFixed(2)}°${geoData.lat >= 0 ? 'N' : 'S'}`,
      longitud_formateada: `${Math.abs(geoData.lon).toFixed(2)}°${geoData.lon >= 0 ? 'E' : 'W'}`,
      zona_horaria_formateada: `UTC${geoData.timezoneUtc >= 0 ? '+' : ''}${geoData.timezoneUtc.toFixed(1)}`,
    },
  };

  const planetaryPositions = {};
  for (const [body, lon] of Object.entries(positions)) {
    const [sign, deg, min] = degreeToSign(lon);
    const house = getHouse(lon, houseCusps);
    planetaryPositions[body] = {
      longitud_ecliptica: lon,
      signo: sign,
      grados_en_signo: deg,
      minutos_en_signo: min,
      casa: house,
      posicion_formateada: `${deg}° ${sign} ${min}'`,
      casa_formateada: `Casa ${house}`,
    };
  }

  const houseCuspsData = [];
  for (let i = 0; i < 12; i++) {
    if (houseCusps[i] !== undefined) {
      const [sign, deg, min] = degreeToSign(houseCusps[i]);
      houseCuspsData.push({
        numero_casa: i + 1,
        longitud_ecliptica: houseCusps[i],
        signo: sign,
        grados_en_signo: deg,
        minutos_en_signo: min,
        posicion_formateada: `${deg}° ${sign} ${min}'`,
      });
    }
  }

  const aspectsData = aspects.map((aspectString) => {
    const match = aspectString.match(
        /^(.+?) (.+?) (.+?) \(Orbe: ([\d.]+)°\)$/,
    );
    if (match) {
      return {
        cuerpo1: match[1],
        aspecto: match[2],
        cuerpo2: match[3],
        orbe: parseFloat(match[4]),
        descripcion_completa: aspectString,
      };
    }
    return { descripcion_completa: aspectString };
  });

  const response = {
    informacion_carta: chartInfo,
    posiciones_planetarias: planetaryPositions,
    cuspides_casas: houseCuspsData,
    aspectos: aspectsData,
    sistema_casas: 'Placidus',
    tipo_zodiaco: 'Tropical',
  };

  return res.status(200).json(response);
});

// Funciones auxiliares (copiadas de tu código original)
function degreeToSign(deg) {
  const signs = ['Aries', 'Tauro', 'Géminis', 'Cáncer', 'Leo', 'Virgo',
    'Libra', 'Escorpio', 'Sagitario', 'Capricornio', 'Acuario', 'Piscis'];
  const signIndex = Math.floor(deg / 30);
  const degreeInSign = Math.floor(deg % 30);
  const minuteInSign = Math.floor((deg % 1) * 60);
  return [signs[signIndex], degreeInSign, minuteInSign];
}

function getHouse(position, houseCusps) {
  if (!houseCusps || houseCusps.length === 0) return 1;

  for (let i = 0; i < 12; i++) {
    const cuspCurrent = houseCusps[i];
    const cuspNext = houseCusps[(i + 1) % 12];
    if (cuspNext < cuspCurrent) {
      if (position >= cuspCurrent || position < cuspNext) return i + 1;
    } else if (position >= cuspCurrent && position < cuspNext) {
      return i + 1;
    }
  }
  return 12;
}

function calculateAspects(positions, orbs, orbLuminaryBonus) {
  const bodies = Object.keys(positions);
  const result = [];
  const aspectsInfo = {
    Conjunción: [0, orbs.major],
    Oposición: [180, orbs.major],
    Trígono: [120, orbs.major],
    Cuadratura: [90, orbs.major],
    Sextil: [60, orbs.medium],
    Quincuncio: [150, orbs.minor],
    Sesquicuadratura: [135, orbs.minor],
    Semicuadratura: [45, orbs.minor],
    Semisextil: [30, orbs.minor],
  };

  for (let i = 0; i < bodies.length; i++) {
    for (let j = i + 1; j < bodies.length; j++) {
      const body1 = bodies[i];
      const body2 = bodies[j];
      const pos1 = positions[body1];
      const pos2 = positions[body2];

      if (pos1 === undefined || pos2 === undefined) continue;

      let difference = Math.abs(pos1 - pos2);
      difference = Math.min(difference, 360 - difference);

      for (const [aspectName, [angle, baseOrb]] of Object.entries(aspectsInfo)) {
        let currentOrb = baseOrb;
        const isLuminary = body1 === 'Sol' || body1 === 'Luna' ||
                           body2 === 'Sol' || body2 === 'Luna';
        const isMajorAspect = baseOrb === orbs.major;

        if (isLuminary && isMajorAspect) {
          currentOrb += orbLuminaryBonus;
        }

        if (Math.abs(difference - angle) <= currentOrb) {
          const orbValue = Math.abs(difference - angle);
          const aspectStr = `${body1} ${aspectName} ${body2} ` +
                            `(Orbe: ${orbValue.toFixed(2)}°)`;
          result.push(aspectStr);
        }
      }
    }
  }
  return result;
}
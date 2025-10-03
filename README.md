# Natal Chart Cloud Function

Esta es una Cloud Function aislada para generar cartas natales astrológicas usando la biblioteca Swiss Ephemeris (swisseph). Cumple con los requisitos de licencia open source de Swiss Ephemeris al ser pública.

## Requisitos
- Node.js 18+
- Firebase CLI para deployment.
- Archivos de efemérides en la carpeta `ephe/` (descárgalos de [Swiss Ephemeris](https://www.astro.com/swisseph/swephinfo_e.htm)).
- Secret `GOOGLE_MAPS_API_KEY` configurado en Firebase/Google Cloud.

## Instalación
1. Clona este repo.
2. Instala dependencias: `npm install`.
3. Copia tus archivos de efemérides (e.g., seas.swe, semo.swe) a `ephe/`.

## Uso
- Endpoint: POST con body JSON { year, month, day, hour, minute, placeId }.
- Devuelve JSON con la carta natal (posiciones, casas, aspectos).

## Deployment
Ver instrucciones en el proyecto principal o usa Firebase CLI:
`firebase deploy --only functions:generateNatalChart`

## Licencia
GPL-3.0 (para cumplir con Swiss Ephemeris). El resto del proyecto puede ser propietario.



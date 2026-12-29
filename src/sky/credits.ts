/** The app must show these: the data licenses require it. */
export const DATA_CREDITS = [
  {
    text: "Deep-sky objects adapted from OpenNGC by Mattia Verga, CC BY-SA 4.0",
    source: "https://github.com/mattiaverga/OpenNGC",
    license: "https://creativecommons.org/licenses/by-sa/4.0/",
  },
  {
    text: "Stars adapted from the IAU Catalog of Star Names by the IAU Working Group on Star Names, CC BY",
    source: "https://exopla.net/star-names/modern-iau-star-names/",
    license: "https://creativecommons.org/licenses/by/4.0/",
  },
  {
    text: "Comet elements from the IAU Minor Planet Center",
    source: "https://www.minorplanetcenter.net/iau/MPCORB/CometEls.txt",
    license: null,
  },
] as const;

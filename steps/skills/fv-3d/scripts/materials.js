// Six materials that hold up close, made for the light of stage.js. Sizes are in scene units: `thick` is how thick the thing is.
import * as T from "three";

const M = (o) => new T.MeshPhysicalMaterial(o);
export const chrome = (color = "#ffffff") =>
  M({ color, metalness: 1, roughness: 0.05, envMapIntensity: 1.2 });
export const glass = (color = "#8fe3e0", thick = 1) =>
  M({
    color: "#ffffff",
    transmission: 1,
    roughness: 0.04,
    ior: 1.45,
    thickness: thick * 0.7,
    attenuationColor: new T.Color(color),
    attenuationDistance: thick * 1.6,
    envMapIntensity: 1.5,
  });
export const honey = (color = "#e88a00", thick = 1) =>
  M({
    color: "#ffd98a",
    transmission: 0.9,
    roughness: 0.12,
    ior: 1.49,
    thickness: thick * 0.8,
    attenuationColor: new T.Color(color),
    attenuationDistance: thick * 0.9,
    emissive: new T.Color(color),
    emissiveIntensity: 0.28,
    clearcoat: 1,
    clearcoatRoughness: 0.04,
    envMapIntensity: 1,
  });
export const plastic = (color = "#ff3f6c") =>
  M({ color, roughness: 0.36, clearcoat: 0.7, clearcoatRoughness: 0.12, envMapIntensity: 0.6 });
export const rubber = (color = "#2f56e0") =>
  M({
    color,
    roughness: 0.82,
    sheen: 0.6,
    sheenRoughness: 0.5,
    sheenColor: new T.Color(color).lerp(new T.Color("#fff"), 0.5),
    envMapIntensity: 0.25,
  });
export const clay = (color = "#e9b48c") => M({ color, roughness: 1, envMapIntensity: 0.25 });

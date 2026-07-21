function layoutError(code, message, details = {}) {
  return Object.assign(new Error(message), { code, ...details });
}

export function deriveLayers(rack) {
  const dividers = rack?.dividers_u;
  const heightU = Number(rack?.height_u);
  const reserveU = Number(rack?.reserve_u_per_layer ?? 2);

  if (
    heightU !== 42
    || !Array.isArray(dividers)
    || dividers.length !== 3
    || dividers.some((value) => !Number.isInteger(value))
    || dividers[0] !== 12
    || !(12 < dividers[1] && dividers[1] < dividers[2] && dividers[2] < heightU)
  ) {
    throw layoutError("DIVIDER_LAYOUT_INVALID", `${rack?.id ?? "Rack"} divider layout is invalid`, {
      rack_id: rack?.id ?? null,
      dividers_u: dividers,
    });
  }

  const ranges = [
    [1, dividers[0]],
    [dividers[0] + 1, dividers[1]],
    [dividers[1] + 1, dividers[2]],
    [dividers[2] + 1, heightU],
  ];

  return ranges.map(([startU, endU], index) => {
    const capacityU = endU - startU + 1;
    return {
      id: `L0${index + 1}`,
      start_u: startU,
      end_u: endU,
      capacity_u: capacityU,
      reserve_u: reserveU,
      usable_u: Math.max(0, capacityU - reserveU),
    };
  });
}

export function packDevices(rack, devices) {
  const layers = deriveLayers(rack);
  const layerById = new Map(layers.map((layer) => [layer.id, layer]));
  const placements = [];

  for (const layer of layers) {
    const layerDevices = devices
      .filter((device) => device.layer_id === layer.id && device.status !== "cancelled")
      .sort((left, right) => Number(right.u_size) - Number(left.u_size) || left.id.localeCompare(right.id));
    let nextU = layer.start_u;

    for (const device of layerDevices) {
      const sizeU = Number(device.u_size);
      if (!Number.isInteger(sizeU) || sizeU <= 0) {
        throw layoutError("DEVICE_U_INVALID", `${device.id} has an invalid U size`, { device_id: device.id });
      }
      if (nextU + sizeU - 1 > layer.start_u + layer.usable_u - 1) {
        throw layoutError("LAYER_U_EXCEEDED", `${rack.id} ${layer.id} exceeds usable U capacity`, {
          rack_id: rack.id,
          layer_id: layer.id,
        });
      }
      placements.push({
        device_id: device.id,
        rack_id: rack.id,
        layer_id: layer.id,
        start_u: nextU,
        end_u: nextU + sizeU - 1,
      });
      nextU += sizeU;
    }
  }

  const unknownLayer = devices.find((device) => device.status !== "cancelled" && !layerById.has(device.layer_id));
  if (unknownLayer) {
    throw layoutError("LAYER_NOT_FOUND", `${unknownLayer.layer_id} does not exist in ${rack.id}`, {
      rack_id: rack.id,
      layer_id: unknownLayer.layer_id,
      device_id: unknownLayer.id,
    });
  }

  return placements;
}

// Round 2, Phase 6.6: print a receipt on a 58 mm Bluetooth thermal printer (ESC/POS) with Web
// Bluetooth (Chrome on Android and laptops). The phone asks once which printer; after that the
// same printer is used until the page is reloaded.

// The services cheap ESC/POS printers usually offer for writing.
const SERVICES = ["000018f0-0000-1000-8000-00805f9b34fb", "e7810a71-73ae-499d-8c15-faa9aef0c3f2", "0000ff00-0000-1000-8000-00805f9b34fb", "49535343-fe7d-4ae5-8fa9-9fafd205e455"];

type Characteristic = { properties: { write: boolean; writeWithoutResponse: boolean }; writeValueWithoutResponse?: (b: BufferSource) => Promise<void>; writeValue: (b: BufferSource) => Promise<void> };
type Bluetooth = {
  requestDevice(o: { acceptAllDevices: boolean; optionalServices: string[] }): Promise<{
    name?: string;
    gatt?: { connected: boolean; connect(): Promise<{ getPrimaryServices(): Promise<{ getCharacteristics(): Promise<Characteristic[]> }[]> }> };
  }>;
};

let cached: Characteristic | null = null;
let printerName = "";

export function bluetoothAvailable(): boolean {
  return typeof navigator !== "undefined" && "bluetooth" in navigator;
}

async function writable(): Promise<Characteristic> {
  if (cached) return cached;
  const bt = (navigator as unknown as { bluetooth: Bluetooth }).bluetooth;
  const device = await bt.requestDevice({ acceptAllDevices: true, optionalServices: SERVICES });
  if (!device.gatt) throw new Error("That device can't print");
  const server = await device.gatt.connect();
  for (const service of await server.getPrimaryServices()) {
    for (const c of await service.getCharacteristics()) {
      if (c.properties.write || c.properties.writeWithoutResponse) {
        cached = c;
        printerName = device.name ?? "Bluetooth printer";
        return c;
      }
    }
  }
  throw new Error("No printer found on that device. Choose the receipt printer.");
}

/** Send ESC/POS bytes in small pieces (Bluetooth LE takes about 180 bytes at a time). */
export async function printBluetooth(bytes: Uint8Array): Promise<string> {
  const c = await writable();
  try {
    for (let i = 0; i < bytes.length; i += 180) {
      const chunk = bytes.slice(i, i + 180);
      if (c.properties.writeWithoutResponse && c.writeValueWithoutResponse) await c.writeValueWithoutResponse(chunk);
      else await c.writeValue(chunk);
    }
  } catch (e) {
    cached = null; // the printer went away: ask again next time
    throw e;
  }
  return printerName;
}

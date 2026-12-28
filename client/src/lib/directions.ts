/**
 * Builds a Google Maps Directions URL for clinic or home-visit appointments.
 * Returns null for online visits or when no valid coordinates/address exist.
 */
export function isValidMapCoord(lat: unknown, lng: unknown): boolean {
  const nLat = lat != null ? Number(lat) : NaN;
  const nLng = lng != null ? Number(lng) : NaN;
  return (
    Number.isFinite(nLat) &&
    Number.isFinite(nLng) &&
    nLat >= -90 &&
    nLat <= 90 &&
    nLng >= -180 &&
    nLng <= 180 &&
    !(nLat === 0 && nLng === 0)
  );
}

export function getAppointmentDirectionsUrl(appointment: any): string | null {
  if (!appointment || appointment.visitType === "online") return null;

  if (appointment.visitType === "home") {
    const lat = appointment.patientLatitude;
    const lng = appointment.patientLongitude;
    if (isValidMapCoord(lat, lng)) {
      return `https://www.google.com/maps/dir/?api=1&destination=${Number(lat)},${Number(lng)}`;
    }
    const addr = String(appointment.patientAddress || "").trim();
    if (addr) {
      return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(addr)}`;
    }
    return null;
  }

  // Clinic / in-person visit
  const provider = appointment.provider;
  const lat = appointment.clinicLatitude ?? provider?.latitude;
  const lng = appointment.clinicLongitude ?? provider?.longitude;
  if (isValidMapCoord(lat, lng)) {
    return `https://www.google.com/maps/dir/?api=1&destination=${Number(lat)},${Number(lng)}`;
  }

  const addr = String(
    appointment.clinicAddress ||
      provider?.primaryServiceLocation ||
      provider?.clinicFormattedAddress ||
      provider?.clinicAddress ||
      provider?.city ||
      "",
  ).trim();
  if (addr) {
    return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(addr)}`;
  }
  return null;
}

export const aircraftPhotoMaxBytes = 3_000_000;
export const aircraftPhotoTypes = ['image/jpeg','image/png','image/webp'] as const;
export const aircraftPhotoRequired = 'Upload an aircraft photo before saving.';
export const aircraftPhotoRejected = 'This photo upload is no longer available. Upload the photo again.';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function aircraftPhotoId(value:unknown):string|null {
 return typeof value==='string'&&uuid.test(value)?value.toLowerCase():null;
}

export function validAircraftPhoto(file:Pick<File,'size'|'type'>):boolean {
 return file.size>0&&file.size<=aircraftPhotoMaxBytes&&aircraftPhotoTypes.some(type=>type===file.type);
}

import { ControllerId } from 'controlwrap';
import { hintGlyphCtx, hintPlayerIndex, renderKeyText } from 'domgameui';
import { t } from '../i18n';

/** "Players", with the button that opens the room panel on the device in use. */
export function roomPanelLabel(): unknown[] {
	const index = hintPlayerIndex();
	if (ControllerId.isVirtual(index)) return [t('Players')];
	const key = ControllerId.isGamepad(index) ? '%info%' : '%Tab%';
	return renderKeyText(`${key} ${t('Players')}`, hintGlyphCtx(index));
}

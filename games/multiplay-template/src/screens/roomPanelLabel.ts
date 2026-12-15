import { ControllerId } from 'controlwrap';
import { hintGlyphCtx, hintPlayerIndex, renderKeyText } from 'domgameui';
import { t } from '../i18n';

/** "Players", with the key that opens the room panel. `tab` where the keyboard's Tab does. */
export function roomPanelLabel(tab = true): unknown[] {
	const index = hintPlayerIndex();
	if (ControllerId.isVirtual(index)) return [t('Players')];
	const key = tab && !ControllerId.isGamepad(index) ? '%nextTab%' : '%info%';
	return renderKeyText(`${key} ${t('Players')}`, hintGlyphCtx(index));
}

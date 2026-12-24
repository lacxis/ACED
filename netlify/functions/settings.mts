import { handle } from '../../server/lib/handler';
import { settings, type SettingsInput } from '../../server/settings';

export default handle((store, caller, input: SettingsInput) => settings(store, caller, input));

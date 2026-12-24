import { handle } from '../../server/lib/handler';
import { notify } from '../../server/notify';

export default handle((store, caller, input: Parameters<typeof notify>[2]) => notify(store, caller, input));

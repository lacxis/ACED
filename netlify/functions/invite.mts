import { handle } from '../../server/lib/handler';
import { createInvite } from '../../server/invite';

export default handle((store, caller, input: Parameters<typeof createInvite>[2]) => createInvite(store, caller, input));

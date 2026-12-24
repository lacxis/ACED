import { handle } from '../../server/lib/handler';
import { invite, type InviteActionInput } from '../../server/invite';

export default handle((store, caller, input: InviteActionInput) => invite(store, caller, input));

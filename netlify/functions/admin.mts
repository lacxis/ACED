import { handle } from '../../server/lib/handler';
import { admin, firebaseAdminAuth, type AdminInput } from '../../server/admin';

export default handle((store, caller, input: AdminInput) => admin(store, caller, input, firebaseAdminAuth));

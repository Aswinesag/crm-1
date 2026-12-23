const express = require("express");
const { protect } = require("../middleware/auth");
const { authorize } = require('../middleware/authorize');
const { authorizeRoleAssignment } = require('../middleware/authorizeRoleAssignment');
const { requireCompanySourceScopes } = require('../middleware/requireCompanySourceScopes');
const {
  createUser,
  getAllUsers,
  getSelfOrSubordinates,
  updateUser,
  deleteUser,
  updateSelfProfile,
  getDeletedUsers,
  deleteAvatar
} = require("../controllers/userController");
const upload = require('../middleware/multer');
const router = express.Router();

// Protect all routes
router.use(protect);

// The registry, rather than the legacy role list, controls administration.
router.get("/", authorize('user_management', 'view'), getAllUsers);

// Creating a user also requires the role-assignment check below.
router.post(
  "/",
  authorize('user_management', 'create'),
  requireCompanySourceScopes('user_directory'),
  authorizeRoleAssignment({ required: true }),
  createUser
);

// GET self or subordinates (All authenticated users)
router.get("/self-or-subordinates", getSelfOrSubordinates);

// NEW: Self-update route (any logged-in user)
router.put('/me', upload.single('avatar'), updateSelfProfile);

router.delete('/me/avatar', deleteAvatar);

// A submitted role triggers the additional role-assignment authorization.
router.put(
  "/:id",
  authorize('user_management', 'edit'),
  requireCompanySourceScopes('user_directory'),
  authorizeRoleAssignment(),
  updateUser
);

// The registry controls deletion; the controller protects Super Admin targets.
router.delete("/:id", authorize('user_management', 'delete'), requireCompanySourceScopes('user_directory'), deleteUser);

// Deleted-user visibility is the same user-management view decision.
router.get('/trash', authorize('user_management', 'view'), getDeletedUsers);

module.exports = router;

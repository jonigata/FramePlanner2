<script type="ts">
  import { materialBucketOpen } from '../materialBucket/materialBucketStore';
  import { gadgetFileSystem } from '../filemanager/fileManagerStore';
  import BaseRootButton from './BaseRootButton.svelte';
  import stampIcon from '../assets/stamp.webp';
  import { _ } from 'svelte-i18n';
  import { toastStore } from '@skeletonlabs/skeleton';


  function openMaterialBucket() {
    if (!$gadgetFileSystem) {
      toastStore.trigger({ message: $_('messages.storageNotReady'), timeout: 5000 });
      return;
    }
    $materialBucketOpen = !$materialBucketOpen;
  }
</script>

<BaseRootButton icon={stampIcon} alt={"stamps"} hint={$_('ui.materialBucket')} origin={"bottomleft"} location={[0,2]} on:click={openMaterialBucket}/>
